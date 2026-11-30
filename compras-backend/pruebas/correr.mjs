// Corre las pruebas del Sistema de Compras con un solo comando.
//
//   npm test             → todas
//   npm test circuito    → solo las suites cuyo nombre contenga "circuito"
//
// Cada corrida arma su propio mundo y lo desarma al terminar:
//   - una base NUEVA, <DB_NAME>_prueba, que se borra al final (la de trabajo no
//     se toca);
//   - un Sistema de Costos de mentira, que comparte proveedores con la clave
//     entre sistemas (las suites le cambian lo que contesta por /control);
//   - el servidor de Compras en un puerto libre, apuntando a los dos.
// Solo con la base local: contra otra, no corre.
import { spawn } from "child_process";
import http from "http";
import net from "net";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import mysql from "mysql2/promise";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const BACKEND = path.join(AQUI, "..");
dotenv.config({ path: path.join(BACKEND, ".env"), quiet: true });

const SUITES = [
  { archivo: "sincronizacion.mjs", nombre: "Qué se trae de Costos: los proveedores con CUIT (la regla)", servidor: false },
  { archivo: "circuito.mjs",       nombre: "El circuito: usuarios, obras propias, nota, aprobación, cotización y cuadro", servidor: true },
  { archivo: "mudanza.mjs",        nombre: "La mudanza: traer de la base de Costos lo que es de compras", servidor: false },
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

// ── La base de prueba ────────────────────────────────────────────────────
const BASE_PRUEBA = `${process.env.DB_NAME || "comprasmdf"}_prueba`;
const raiz = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD };
const admin = await mysql.createConnection(raiz);
await admin.query(`DROP DATABASE IF EXISTS \`${BASE_PRUEBA}\``);
await admin.query(`CREATE DATABASE \`${BASE_PRUEBA}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);

// ── El Costos de mentira ─────────────────────────────────────────────────
const CLAVE = "prueba-" + crypto.randomBytes(12).toString("hex");
const WEBHOOK = "wh-" + crypto.randomBytes(8).toString("hex");
const falso = { proveedores: [], pedidos: [] };
const servidorCostos = http.createServer((req, res) => {
  const contestar = (st, d) => { res.writeHead(st, { "Content-Type": "application/json" }); res.end(JSON.stringify(d)); };
  if (req.url === "/control" && req.method === "POST") {
    let cuerpo = "";
    req.on("data", (c) => (cuerpo += c));
    req.on("end", () => { Object.assign(falso, JSON.parse(cuerpo || "{}")); contestar(200, { ok: true }); });
    return;
  }
  if (req.url === "/control") return contestar(200, falso);
  falso.pedidos.push(req.url);
  if (req.headers["x-clave-sistemas"] !== CLAVE) return contestar(401, { message: "Clave inválida" });
  if (req.url === "/api/proveedores/compartidos") return contestar(200, falso.proveedores);
  contestar(404, { message: "No existe" });
});
const puertoCostos = await puertoLibre();
await new Promise((r) => servidorCostos.listen(puertoCostos, "127.0.0.1", r));

// ── El servidor de Compras ───────────────────────────────────────────────
const puerto = await puertoLibre();
const ENV = {
  ...process.env, DB_NAME: BASE_PRUEBA, PORT: String(puerto), NODE_ENV: "test",
  COSTOS_API: `http://127.0.0.1:${puertoCostos}/api`, CLAVE_ENTRE_SISTEMAS: CLAVE, ULTRAMSG_WEBHOOK_TOKEN: WEBHOOK,
  // Nada sale de verdad: ni WhatsApp ni correo.
  ULTRAMSG_INSTANCE: "", ULTRAMSG_TOKEN: "", SMTP_HOST: "", SMTP_USER: "", SMTP_PASS: "",
  WHATSAPP_CONTROL_GESTION: "", WHATSAPP_COMPRAS: "", EMAIL_CONTROL_GESTION: "", EMAIL_COMPRAS: "",
};

function levantarServidor() {
  return new Promise((resolve, reject) => {
    const hijo = spawn(process.execPath, ["server.js"], { cwd: BACKEND, env: ENV, stdio: ["ignore", "pipe", "pipe"] });
    let salida = "";
    const alTiempo = setTimeout(() => { hijo.kill(); reject(new Error(`El servidor no arrancó en 60s.\n${salida.slice(-1500)}`)); }, 60000);
    hijo.stdout.on("data", (d) => {
      salida += d.toString();
      if (salida.includes("Servidor corriendo en puerto")) { clearTimeout(alTiempo); resolve(hijo); }
    });
    hijo.stderr.on("data", (d) => (salida += d.toString()));
    hijo.on("exit", (code) => { clearTimeout(alTiempo); reject(new Error(`El servidor murió con código ${code}.\n${salida.slice(-1500)}`)); });
  });
}

function correrSuite(suite) {
  return new Promise((resolve) => {
    const hijo = spawn(process.execPath, [path.join(AQUI, suite.archivo)], {
      cwd: BACKEND,
      env: { ...ENV, API_BASE: `http://localhost:${puerto}/api`, COSTOS_FALSO: `http://127.0.0.1:${puertoCostos}` },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let salida = "";
    hijo.stdout.on("data", (d) => (salida += d.toString()));
    hijo.stderr.on("data", (d) => (salida += d.toString()));
    hijo.on("close", (code) => {
      const m = [...salida.matchAll(/(\d+)\s+pasaron,\s+(\d+)\s+fallaron/g)].pop();
      resolve({ pasaron: m ? Number(m[1]) : 0, fallaron: m ? Number(m[2]) : (code === 0 ? 0 : null), code, salida });
    });
  });
}

console.log(`\n🧪 ${aCorrer.length} suite(s) · base ${BASE_PRUEBA} · servidor en el puerto ${puerto}\n`);
let servidor = null, total = 0, rojas = 0, problemas = 0;
try {
  if (aCorrer.some((s) => s.servidor)) servidor = await levantarServidor();
  for (const s of aCorrer) {
    const r = await correrSuite(s);
    total += r.pasaron; rojas += r.fallaron || 0;
    const ok = r.fallaron === 0 && r.code === 0;
    if (!ok) problemas++;
    console.log(`${ok ? "✅" : "❌"} ${s.nombre} — ${r.pasaron} pasaron, ${r.fallaron ?? "?"} fallaron`);
    if (!ok) console.log(r.salida.split("\n").filter((l) => /❌|Error|error/.test(l)).slice(0, 25).map((l) => "     " + l).join("\n"));
  }
} catch (e) {
  console.error("⛔", e.message);
  problemas++;
} finally {
  servidor?.kill();
  servidorCostos.close();
  await admin.query(`DROP DATABASE IF EXISTS \`${BASE_PRUEBA}\``);
  for (const extra of [`${BASE_PRUEBA}_mudanza`, `${BASE_PRUEBA}_costos`]) await admin.query(`DROP DATABASE IF EXISTS \`${extra}\``);
  await admin.end();
}
console.log(`\n${problemas ? "❌" : "✅"} ${total} pruebas en verde, ${rojas} en rojo${problemas ? ` · ${problemas} suite(s) con problemas` : ""}\n`);
process.exit(problemas ? 1 : 0);
