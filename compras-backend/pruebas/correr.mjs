// Corre las pruebas del Sistema de Compras con un solo comando.
//
//   npm test             → todas
//   npm test circuito    → solo las suites cuyo nombre contenga "circuito"
//
// Cada suite arma su propio mundo y lo desarma al terminar:
//   - una base NUEVA (<DB_NAME>_prueba...), que se borra al final (la de
//     trabajo no se toca);
//   - el servidor de Compras en un puerto libre, apuntando a ella, con su
//     configuración (la del circuito, sin WhatsApp; la de Meta, con un Meta de
//     mentira);
//   - la IA y Meta son simuladores (pruebas/simuladores.mjs) que levanta la
//     misma suite: nada sale a internet, ni WhatsApp ni la API de Claude.
// Solo con la base local: contra otra, no corre.
import { spawn } from "child_process";
import net from "net";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import mysql from "mysql2/promise";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const BACKEND = path.join(AQUI, "..");
dotenv.config({ path: path.join(BACKEND, ".env"), quiet: true });

// La configuración de WhatsApp de la suite de Meta (el Meta de mentira la conoce).
const META = (p) => ({
  WHATSAPP_TOKEN: "token-de-prueba", WHATSAPP_PHONE_NUMBER_ID: "123456", WHATSAPP_API_VERSION: "v23.0",
  WHATSAPP_PLANTILLA_PEDIDO: "pedido_cotizacion", WHATSAPP_PLANTILLA_RECOTIZACION: "pedido_mejora", WHATSAPP_PLANTILLA_IDIOMA: "es_AR",
  WHATSAPP_VERIFY_TOKEN: "palabra-de-prueba", WHATSAPP_APP_SECRET: "secreto-de-prueba-" + p.semilla,
  WHATSAPP_GRAPH_URL: `http://127.0.0.1:${p.meta}`,
});

const SUITES = [
  { archivo: "circuito.mjs", nombre: "El circuito: nota, subnotas, autorizar (WhatsApp sin configurar), cuadros, adjudicar y recotizar", servidor: true, base: "" },
  { archivo: "whatsapp.mjs", nombre: "WhatsApp de Meta y lectura con IA (los dos simulados)", servidor: true, base: "_wa", env: META },
  { archivo: "migracion.mjs", nombre: "Una base de antes del circuito nuevo se actualiza sola al arrancar", servidor: false, base: "_migracion" },
  { archivo: "mudanza.mjs", nombre: "La mudanza: traer de la base de Costos lo que es de compras", servidor: false },
];

const filtro = process.argv.slice(2).filter((a) => !a.startsWith("--"))[0] || null;
const aCorrer = filtro ? SUITES.filter((s) => s.archivo.includes(filtro) || s.nombre.toLowerCase().includes(filtro.toLowerCase())) : SUITES;
if (!aCorrer.length) { console.error(`No hay ninguna suite que coincida con "${filtro}".`); process.exit(1); }

const { esBaseLocal } = await import("../utils/guardaEsquema.js");
if (!esBaseLocal()) {
  console.error(`❌ Las pruebas solo corren contra la base local, y DB_HOST es "${process.env.DB_HOST || "(vacío)"}".`);
  process.exit(1);
}

function puertoLibre() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

const BASE_PRUEBA = `${process.env.DB_NAME || "comprasmdf"}_prueba`;
const raiz = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const admin = await mysql.createConnection(raiz);
const nuevaBase = async (nombre) => {
  await admin.query(`DROP DATABASE IF EXISTS \`${nombre}\``);
  await admin.query(`CREATE DATABASE \`${nombre}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
};

// Lo de todas: nada sale de verdad (ni WhatsApp, ni correo, ni la IA).
const BASE_ENV = {
  ...process.env, NODE_ENV: "test",
  ULTRAMSG_WEBHOOK_TOKEN: "wh-" + crypto.randomBytes(8).toString("hex"),
  ULTRAMSG_INSTANCE: "", ULTRAMSG_TOKEN: "", SMTP_HOST: "", SMTP_USER: "", SMTP_PASS: "",
  WHATSAPP_CONTROL_GESTION: "", WHATSAPP_COMPRAS: "", EMAIL_CONTROL_GESTION: "", EMAIL_COMPRAS: "",
  WHATSAPP_TOKEN: "", WHATSAPP_PHONE_NUMBER_ID: "", WHATSAPP_PLANTILLA_PEDIDO: "", WHATSAPP_PLANTILLA_RECOTIZACION: "",
  WHATSAPP_VERIFY_TOKEN: "", WHATSAPP_APP_SECRET: "", WHATSAPP_GRAPH_URL: "", IA_MODELO_RAPIDO: "", IA_MODELO_FINO: "",
  ANTHROPIC_API_KEY: "clave-de-prueba",
  // Un presupuesto que llega en varios mensajes se junta: en las pruebas, 300 ms.
  WHATSAPP_ESPERA_MS: "300",
};

function levantarServidor(env) {
  return new Promise((resolve, reject) => {
    const hijo = spawn(process.execPath, ["server.js"], { cwd: BACKEND, env, stdio: ["ignore", "pipe", "pipe"] });
    let salida = "";
    const alTiempo = setTimeout(() => { hijo.kill(); reject(new Error(`El servidor no arrancó en 60s.\n${salida.slice(-1500)}`)); }, 60000);
    hijo.stdout.on("data", (d) => {
      salida += d.toString();
      if (salida.includes("Servidor corriendo en puerto")) { clearTimeout(alTiempo); resolve(hijo); }
    });
    hijo.stderr.on("data", (d) => (salida += d.toString()));
    hijo.on("exit", (code) => { clearTimeout(alTiempo); reject(new Error(`El servidor murió con código ${code}.\n${salida.slice(-1500)}`)); });
    hijo.salida = () => salida;
  });
}

function correrSuite(suite, env) {
  return new Promise((resolve) => {
    const hijo = spawn(process.execPath, [path.join(AQUI, suite.archivo)], { cwd: BACKEND, env, stdio: ["ignore", "pipe", "pipe"] });
    let salida = "";
    hijo.stdout.on("data", (d) => (salida += d.toString()));
    hijo.stderr.on("data", (d) => (salida += d.toString()));
    hijo.on("close", (code) => {
      const m = [...salida.matchAll(/(\d+)\s+pasaron,\s+(\d+)\s+fallaron/g)].pop();
      resolve({ pasaron: m ? Number(m[1]) : 0, fallaron: m ? Number(m[2]) : (code === 0 ? 0 : null), code, salida });
    });
  });
}

const VERBOSO = process.argv.includes("--ver");
console.log(`\n🧪 ${aCorrer.length} suite(s) · bases ${BASE_PRUEBA}*\n`);
let total = 0, rojas = 0, problemas = 0;
const bases = new Set([BASE_PRUEBA]);
try {
  for (const s of aCorrer) {
    const puertos = { api: await puertoLibre(), ia: await puertoLibre(), meta: await puertoLibre(), semilla: crypto.randomBytes(4).toString("hex") };
    const base = BASE_PRUEBA + (s.base || "");
    bases.add(base);
    const env = {
      ...BASE_ENV, ...(s.env ? s.env(puertos) : {}), DB_NAME: base, PORT: String(puertos.api),
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${puertos.ia}`,
      SIMULADOR_IA_PUERTO: String(puertos.ia), SIMULADOR_META_PUERTO: String(puertos.meta),
      API_BASE: `http://localhost:${puertos.api}/api`,
    };
    let servidor = null;
    let r;
    try {
      await nuevaBase(base);
      if (s.servidor) servidor = await levantarServidor(env);
      r = await correrSuite(s, env);
    } catch (e) {
      r = { pasaron: 0, fallaron: null, code: 1, salida: `⛔ ${e.message}` };
    } finally {
      servidor?.kill();
    }
    total += r.pasaron; rojas += r.fallaron || 0;
    const ok = r.fallaron === 0 && r.code === 0;
    if (!ok) problemas++;
    console.log(`${ok ? "✅" : "❌"} ${s.nombre} — ${r.pasaron} pasaron, ${r.fallaron ?? "?"} fallaron`);
    if (!ok) console.log(r.salida.split("\n").filter((l) => /❌|⛔|Error|error/.test(l)).slice(0, 30).map((l) => "     " + l).join("\n"));
    if (VERBOSO) {
      console.log(r.salida);
      if (servidor?.salida) console.log("── Lo que dijo el servidor:\n" + servidor.salida().slice(-6000));
    }
  }
} catch (e) {
  console.error("⛔", e.message);
  problemas++;
} finally {
  for (const b of bases) {
    await admin.query(`DROP DATABASE IF EXISTS \`${b}\``);
    for (const extra of ["_mudanza", "_costos"]) await admin.query(`DROP DATABASE IF EXISTS \`${b}${extra}\``);
  }
  await admin.end();
}
console.log(`\n${problemas ? "❌" : "✅"} ${total} pruebas en verde, ${rojas} en rojo${problemas ? ` · ${problemas} suite(s) con problemas` : ""}\n`);
process.exit(problemas ? 1 : 0);
