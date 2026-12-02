// La mudanza: trae a la base de Compras lo que era de compras en la base de Costos.
//
// Se corre UNA vez, el día que Compras pasa a ser un sistema aparte (pedido de
// José, 29/11/2026). Copia, con los MISMOS números (así cada cotización sigue
// apuntando a su nota y a su proveedor):
//
//   usuarios        los de compras (jefe de obra, control de gestión, compras),
//                   con su contraseña de siempre: entran con la misma que usaban.
//                   Los socios y contadoras NO (nadie cruza); si alguno creó una
//                   nota de pedido, se copia DADO DE BAJA y sin contraseña que
//                   sirva, solo para que la nota siga diciendo quién la hizo.
//   obras           SOLO las que tienen notas de pedido, con su número y su
//                   nombre (las cerradas o borradas en Costos, cerradas): así
//                   cada nota sigue teniendo su obra. De ahí en adelante las obras
//                   de Compras son de Compras: el resto las crea Compras.
//   rubros, glosario, proveedores (con sus rubros), notas de pedido con sus
//   renglones, cotizaciones con sus precios
//
// La base de COSTOS solo se lee (una transacción de solo lectura): no se borra
// ni se cambia nada allá. Lo de compras queda en Costos como estaba, sin uso,
// hasta que se decida borrarlo.
//
// ── Cómo se corre ──────────────────────────────────────────────────────────
// En compras-backend, con el .env apuntando a la base de COMPRAS (DB_*) y estas
// para leer la de COSTOS:
//   COSTOS_DB_HOST, COSTOS_DB_PORT, COSTOS_DB_NAME, COSTOS_DB_USER, COSTOS_DB_PASSWORD
//   COSTOS_DB_SSL=true (Aiven) y, si se tiene, COSTOS_DB_CA_CERT
//
//   node scripts/traer-de-costos.mjs --env .env.mudanza            (los datos en ese archivo)
//   node scripts/traer-de-costos.mjs             ensayo: cuenta lo que traería, no escribe
//   node scripts/traer-de-costos.mjs --aplicar   lo trae
//   node scripts/traer-de-costos.mjs --aplicar --vaciar
//        vacía antes las tablas de Compras (para repetirla si la primera salió mal)
//
// La base de Compras tiene que estar vacía (o usar --vaciar): si el servidor de
// Compras ya arrancó con la conexión a Costos prendida, pudo haber traído
// proveedores con otros números, y mezclarlos rompería las cotizaciones.

import dotenv from "dotenv";
import mysql from "mysql2/promise";
import crypto from "crypto";
import bcrypt from "bcryptjs";

// Con --env <archivo> lee los datos de ese archivo y no del .env de trabajo: las
// claves de producción quedan en un archivo aparte (.env.mudanza, que git ignora).
const iEnv = process.argv.indexOf("--env");
dotenv.config(iEnv > 0 ? { path: process.argv[iEnv + 1], override: true } : {});

const APLICAR = process.argv.includes("--aplicar");
const VACIAR = process.argv.includes("--vaciar");
const ROLES_COMPRAS = ["jefe_obra", "control_gestion", "compras"];

// En el orden en que se insertan (las de arriba no dependen de las de abajo).
const TABLAS = ["usuarios", "obras", "rubros", "items_glosario", "proveedores", "proveedores_rubros",
  "notas_pedido", "notas_pedido_items", "cotizaciones", "cotizacion_items"];

function ssl(prefijo) {
  if (String(process.env[`${prefijo}SSL`] || "").toLowerCase() !== "true") return undefined;
  const ca = process.env[`${prefijo}CA_CERT`];
  return ca ? { rejectUnauthorized: true, ca: ca.replace(/\\n/g, "\n") } : { rejectUnauthorized: false };
}

function datos(prefijo) {
  const d = {
    host: process.env[`${prefijo}HOST`], port: Number(process.env[`${prefijo}PORT`] || 3306),
    database: process.env[`${prefijo}NAME`], user: process.env[`${prefijo}USER`], password: process.env[`${prefijo}PASSWORD`],
  };
  const faltan = ["host", "database", "user"].filter((k) => !d[k]);
  if (faltan.length) throw new Error(`Faltan ${faltan.map((k) => prefijo + k.toUpperCase().replace("DATABASE", "NAME")).join(", ")} en el .env`);
  return d;
}

const salir = (msg) => { console.error(`\n⛔ ${msg}\n`); process.exit(1); };

const origen = datos("COSTOS_DB_");
// En producción Compras va en Aiven, como Costos: con NODE_ENV=production o DB_SSL=true, con SSL.
const destino = datos("DB_");
const sslDestino = ssl("DB_") || (process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : undefined);

if (origen.host === destino.host && origen.database === destino.database && origen.port === destino.port) {
  salir("La base de Costos y la de Compras son la misma: revisá DB_NAME y COSTOS_DB_NAME.");
}

console.log(`\n📦 Traer lo de compras de Costos a Compras ${APLICAR ? "" : "— ENSAYO (no escribe nada)"}`);
console.log(`   Costos  (solo lectura): ${origen.user}@${origen.host}:${origen.port}/${origen.database}`);
console.log(`   Compras (se escribe):   ${destino.user}@${destino.host}:${destino.port}/${destino.database}\n`);

const costos = await mysql.createConnection({ ...origen, ssl: ssl("COSTOS_DB_"), dateStrings: true });
const compras = await mysql.createConnection({ ...destino, ssl: sslDestino, dateStrings: true });

// ── Leer Costos, todo en una foto (transacción de solo lectura) ──────────────
await costos.query("SET SESSION TRANSACTION READ ONLY");
await costos.query("START TRANSACTION READ ONLY");
const leer = async (sql, p = []) => (await costos.query(sql, p))[0];

const filas = {};
filas.notas_pedido = await leer("SELECT * FROM notas_pedido ORDER BY id");
const autores = [...new Set(filas.notas_pedido.map((n) => Number(n.creado_por_id)))];
filas.usuarios = await leer(
  `SELECT * FROM usuarios WHERE rol IN (?)${autores.length ? " OR id IN (?)" : ""} ORDER BY id`,
  autores.length ? [ROLES_COMPRAS, autores] : [ROLES_COMPRAS]
);
// Solo las obras de las notas, con el mismo número; la columna deletedAt (Costos
// las borra "suave") dice si sigue: una borrada allá llega cerrada.
const obrasDeNotas = [...new Set(filas.notas_pedido.map((n) => Number(n.obra_id)))];
filas.obras = (obrasDeNotas.length
  ? await leer("SELECT id, nombre, activa, deletedAt, createdAt, updatedAt FROM obras WHERE id IN (?) ORDER BY id", [obrasDeNotas])
  : []
).map((o) => ({ id: o.id, nombre: o.nombre, activa: o.deletedAt ? 0 : (o.activa ? 1 : 0), createdAt: o.createdAt, updatedAt: o.updatedAt }));
const sinObra = obrasDeNotas.filter((id) => !filas.obras.some((o) => Number(o.id) === id));
for (const t of ["rubros", "items_glosario", "proveedores", "proveedores_rubros", "notas_pedido_items", "cotizaciones", "cotizacion_items"]) {
  filas[t] = await leer(`SELECT * FROM \`${t}\` ORDER BY id`);
}
await costos.query("COMMIT");
await costos.end();

// Los socios y contadoras que hicieron alguna nota: de baja y sin una contraseña
// que sirva. Están solo para que la nota siga diciendo quién la hizo.
const deCostos = [];
for (const u of filas.usuarios) {
  if (ROLES_COMPRAS.includes(String(u.rol))) continue;
  deCostos.push(u.nombre);
  u.rol = "jefe_obra";
  u.activo = 0;
  u.dado_de_baja_at = u.dado_de_baja_at || new Date().toISOString().slice(0, 19).replace("T", " ");
  u.password = bcrypt.hashSync(crypto.randomBytes(24).toString("base64url"), 10);
  u.debe_cambiar_password = 0;
}

// Renglones sueltos (de una nota que ya no está) no se traen: no tendrían dónde ir.
const notas = new Set(filas.notas_pedido.map((n) => Number(n.id)));
const huerfanos = filas.notas_pedido_items.filter((i) => !notas.has(Number(i.nota_pedido_id))).length;
filas.notas_pedido_items = filas.notas_pedido_items.filter((i) => notas.has(Number(i.nota_pedido_id)));
const cotis = filas.cotizaciones.filter((c) => notas.has(Number(c.nota_pedido_id)));
const sinNota = filas.cotizaciones.length - cotis.length;
filas.cotizaciones = cotis;
const idsCot = new Set(cotis.map((c) => Number(c.id)));
filas.cotizacion_items = filas.cotizacion_items.filter((i) => idsCot.has(Number(i.cotizacion_id)));

// Los estados de Costos son los del circuito con Control de Gestión; en
// Compras, desde el 02/12/2026, la nota va directo a Compras: la pendiente de
// gestión llega "enviada" (se divide en subnotas al abrirla) y la aprobada "en
// cotización" (sin subnotas: es del circuito anterior).
const ESTADO_NUEVO = { pendiente_gestion: "enviada", aprobada: "en_cotizacion" };
for (const n of filas.notas_pedido) n.estado = ESTADO_NUEVO[n.estado] || n.estado;

console.log("Lo que hay en Costos para traer:");
for (const t of TABLAS) console.log(`   ${t.padEnd(20)} ${String(filas[t].length).padStart(6)}`);
const roles = filas.usuarios.reduce((a, u) => ((a[u.activo ? u.rol : "de baja"] = (a[u.activo ? u.rol : "de baja"] || 0) + 1), a), {});
console.log(`   (usuarios: ${Object.entries(roles).map(([r, n]) => `${n} ${r}`).join(", ") || "ninguno"})`);
if (deCostos.length) console.log(`   Hicieron notas y son de Costos, van de baja: ${deCostos.join(", ")}`);
if (huerfanos) console.log(`   Se dejan afuera ${huerfanos} renglón(es) de notas que ya no existen.`);
console.log("   Obras: solo las de las notas; las demás las da de alta Compras.");
if (sinObra.length) console.log(`   ⚠️  Notas de obras que en Costos ya no existen (n° ${sinObra.join(", ")}): quedan sin obra a la vista.`);
if (sinNota) console.log(`   Se dejan afuera ${sinNota} cotización(es) de notas que ya no existen.`);

// ── La base de Compras ────────────────────────────────────────────────────────
const columnasDe = async (t) => {
  try { return (await compras.query(`SHOW COLUMNS FROM \`${t}\``))[0].map((c) => c.Field); } catch { return null; }
};
const columnas = {};
for (const t of TABLAS) columnas[t] = await columnasDe(t);
const faltanTablas = TABLAS.filter((t) => !columnas[t]);
if (faltanTablas.length) {
  salir(`En la base de Compras faltan tablas (${faltanTablas.join(", ")}). Arrancá una vez el servidor de Compras ` +
    "contra esa base (las crea solo) y volvé a correr esto.");
}
const ocupadas = [];
for (const t of TABLAS) {
  const [[{ n }]] = await compras.query(`SELECT COUNT(*) n FROM \`${t}\``);
  if (Number(n)) ocupadas.push(`${t} (${n})`);
}
if (ocupadas.length && !VACIAR) {
  salir(`La base de Compras ya tiene datos: ${ocupadas.join(", ")}.\n   La mudanza va sobre una base vacía ` +
    "(los números tienen que ser los de Costos). Si es una prueba anterior, repetila con --vaciar.");
}

if (!APLICAR) {
  console.log(`\nEnsayo terminado${ocupadas.length ? ` (con --vaciar se borrarían antes: ${ocupadas.join(", ")})` : ""}. Para traerlo de verdad: --aplicar\n`);
  await compras.end();
  process.exit(0);
}

await compras.query("SET FOREIGN_KEY_CHECKS = 0");
await compras.beginTransaction();
try {
  if (VACIAR) for (const t of [...TABLAS].reverse()) await compras.query(`DELETE FROM \`${t}\``);
  for (const t of TABLAS) {
    if (!filas[t].length) continue;
    // Solo las columnas que existen en las dos: si a una tabla de Costos le
    // agregaron algo que Compras no tiene (o al revés), no se cae.
    const cols = columnas[t].filter((c) => c in filas[t][0]);
    const marcas = `(${cols.map(() => "?").join(",")})`;
    for (let i = 0; i < filas[t].length; i += 500) {
      const lote = filas[t].slice(i, i + 500);
      await compras.query(
        `INSERT INTO \`${t}\` (${cols.map((c) => `\`${c}\``).join(",")}) VALUES ${lote.map(() => marcas).join(",")}`,
        lote.flatMap((f) => cols.map((c) => f[c]))
      );
    }
  }
  await compras.commit();
} catch (e) {
  await compras.rollback();
  await compras.query("SET FOREIGN_KEY_CHECKS = 1");
  salir(`No se trajo nada (se deshizo todo): ${e.message}`);
}
await compras.query("SET FOREIGN_KEY_CHECKS = 1");

// Verificar: lo que quedó en Compras tiene que ser lo que se leyó de Costos.
let mal = 0;
console.log("\nControl:");
for (const t of TABLAS) {
  const [[{ n }]] = await compras.query(`SELECT COUNT(*) n FROM \`${t}\``);
  const ok = Number(n) === filas[t].length;
  if (!ok) mal++;
  console.log(`   ${ok ? "✅" : "❌"} ${t.padEnd(20)} ${n} de ${filas[t].length}`);
}
await compras.end();
if (mal) salir("Algo no cuadró: revisalo antes de usar el sistema.");
console.log(`\n✅ Listo. Los de compras entran al Sistema de Compras con su email y la contraseña de siempre.`);
console.log("   Falta un administrador de Compras (los de Costos no pasan): crealo con");
console.log('   node scripts/crear-admin.mjs "Nombre y apellido" email@...\n');
