// Una base como la de producción antes del circuito nuevo (el esquema del
// 30/11/2026, en esquema-2026-11-30.json, sacado de una base creada por el
// código de esa fecha), con una nota de cada estado viejo. El servidor nuevo
// arranca contra ella y la tiene que dejar al día sola (sync + migración
// 2026120201), y la segunda vez no tiene que hacer nada.
//
// Importa porque sync() corre antes que las migraciones: un índice nuevo
// declarado en un modelo sobre una columna que todavía no existe tiraba el
// arranque en una base vieja, y una base nueva de las pruebas no lo ve.
import { spawn } from "child_process";
import net from "net";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import bcrypt from "bcryptjs";
import mysql from "mysql2/promise";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let ok = 0, fail = 0;
const check = (n, c, d = "") => { if (c) { console.log(`  ✅ ${n}`); ok++; } else { console.log(`  ❌ ${n} ${d}`); fail++; } };

const BASE = process.env.DB_NAME;
const db = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: BASE, multipleStatements: true });
const q = async (sql, p = []) => (await db.query(sql, p))[0];

console.log("\n── La base del 30/11, con datos");
const esquema = JSON.parse(fs.readFileSync(path.join(AQUI, "esquema-2026-11-30.json"), "utf8"));
await q("SET FOREIGN_KEY_CHECKS = 0");
for (const ddl of Object.values(esquema)) await q(ddl);
await q("SET FOREIGN_KEY_CHECKS = 1");
const hoy = "2026-11-30 10:00:00";
const CLAVE = "clave-de-prueba-123";
await q("INSERT INTO sequelizemeta (name) VALUES ('2026113001-numeros-y-cotizaciones-unicos.mjs')");
await q(`INSERT INTO usuarios (id,nombre,email,password,rol,debe_cambiar_password,activo,createdAt,updatedAt) VALUES
  (1,'Jefe','jefe@prueba.com',?,'jefe_obra',0,1,'${hoy}','${hoy}'), (2,'Compras','compras@prueba.com',?,'compras',0,1,'${hoy}','${hoy}')`,
  [bcrypt.hashSync(CLAVE, 10), bcrypt.hashSync(CLAVE, 10)]);
await q(`INSERT INTO obras (id,nombre,activa,createdAt,updatedAt) VALUES (1,'Obra vieja',1,'${hoy}','${hoy}')`);
await q(`INSERT INTO rubros (id,nombre,activo,createdAt,updatedAt) VALUES (1,'Áridos',1,'${hoy}','${hoy}'), (2,'Eléctricos',1,'${hoy}','${hoy}')`);
await q(`INSERT INTO proveedores (id,nombre,telefono,activo,createdAt,updatedAt) VALUES (1,'Corralón','5493850000001',1,'${hoy}','${hoy}')`);
await q(`INSERT INTO proveedores_rubros (id,proveedor_id,rubro_id) VALUES (1,1,1)`);
await q(`INSERT INTO notas_pedido (id,numero,fecha,obra_id,estado,creado_por_id,createdAt,updatedAt) VALUES
  (1,'NP-2026-0001','2026-11-28',1,'aprobada',1,'${hoy}','${hoy}'),
  (2,'NP-2026-0002','2026-11-29',1,'pendiente_gestion',1,'${hoy}','${hoy}'),
  (3,'NP-2026-0003','2026-11-30',1,'borrador',1,'${hoy}','${hoy}')`);
await q(`INSERT INTO notas_pedido_items (id,nota_pedido_id,rubro_id,descripcion,cantidad,unidad,createdAt,updatedAt) VALUES
  (1,1,1,'Arena',6,'m3','${hoy}','${hoy}'), (2,2,1,'Piedra',4,'m3','${hoy}','${hoy}'), (3,2,2,'Cable',100,'m','${hoy}','${hoy}')`);
await q(`INSERT INTO cotizaciones (id,nota_pedido_id,proveedor_id,fecha,estado,auto_leida,tiene_iva,porcentaje_iva,createdAt,updatedAt) VALUES
  (1,1,1,'2026-11-29','adjudicada',0,0,21,'${hoy}','${hoy}')`);
check("la base vieja quedó armada (con su índice único por nota y proveedor)",
  (await q("SHOW INDEX FROM cotizaciones WHERE Key_name = 'cotizaciones_nota_proveedor_unico'")).length === 2);

function puertoLibre() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
const PUERTO = await puertoLibre();
function arrancar() {
  return new Promise((resolve) => {
    const hijo = spawn(process.execPath, ["server.js"], { cwd: path.join(AQUI, ".."), env: { ...process.env, PORT: String(PUERTO) }, stdio: ["ignore", "pipe", "pipe"] });
    let salida = "";
    const fin = (arranco) => { clearTimeout(t); resolve({ hijo, arranco, salida }); };
    const t = setTimeout(() => { hijo.kill(); fin(false); }, 60000);
    hijo.stdout.on("data", (d) => { salida += d.toString(); if (salida.includes("Servidor corriendo en puerto")) fin(true); });
    hijo.stderr.on("data", (d) => (salida += d.toString()));
    hijo.on("exit", () => fin(false));
  });
}

console.log("\n── Primer arranque del servidor nuevo");
const uno = await arrancar();
check("arranca", uno.arranco, uno.salida.slice(-1500));
check("y aplica las migraciones que le faltan (el circuito nuevo, los proveedores por defecto y sus teléfonos)", /Aplicando 3 migración/.test(uno.salida), uno.salida.slice(-800));
const contactos = await q("SELECT proveedor_id, telefono, principal FROM proveedor_contactos");
check("el teléfono que tenía cada proveedor pasa a ser su contacto principal",
  contactos.length === 1 && contactos[0].proveedor_id === 1 && contactos[0].telefono === "5493850000001" && Number(contactos[0].principal) === 1, JSON.stringify(contactos));

const tipo = async (tabla, col) => (await q(`SHOW COLUMNS FROM \`${tabla}\` LIKE ?`, [col]))[0]?.Type || "";
check("la nota tiene los estados nuevos", (await tipo("notas_pedido", "estado")) === "enum('borrador','enviada','en_cotizacion','cerrada','rechazada')", await tipo("notas_pedido", "estado"));
const notas = Object.fromEntries((await q("SELECT id, estado FROM notas_pedido")).map((n) => [n.id, n.estado]));
check("la aprobada pasa a en cotización, la pendiente de gestión a enviada, el borrador queda",
  notas[1] === "en_cotizacion" && notas[2] === "enviada" && notas[3] === "borrador", JSON.stringify(notas));
check("la cotización tiene los estados nuevos", (await tipo("cotizaciones", "estado")) === "enum('por_enviar','pendiente','recibida','recotizando','adjudicada')");
const [cot] = await q("SELECT * FROM cotizaciones WHERE id = 1");
check("y las columnas nuevas, con su valor de entrada en la que ya estaba",
  cot && cot.subnota_id === null && cot.envio_estado === "sin_enviar" && cot.ronda === 1 && "total_final" in cot && "historial" in cot && "lectura_modelo" in cot, JSON.stringify(cot));
check("los renglones tienen subnota_id, con índice", !!(await tipo("notas_pedido_items", "subnota_id")) &&
  (await q("SHOW INDEX FROM notas_pedido_items WHERE Column_name = 'subnota_id'")).length === 1);
check("el índice único es por subnota y proveedor", (await q("SHOW INDEX FROM cotizaciones WHERE Key_name = 'cotizaciones_subnota_proveedor_unico' AND Non_unique = 0")).length === 2);
check("y ya no por nota y proveedor", (await q("SHOW INDEX FROM cotizaciones WHERE Key_name = 'cotizaciones_nota_proveedor_unico'")).length === 0);
check("la clave foránea de la nota sigue (con su propio índice)",
  (await q("SELECT COUNT(*) n FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'cotizaciones' AND COLUMN_NAME = 'nota_pedido_id' AND REFERENCED_TABLE_NAME = 'notas_pedido'", [BASE]))[0].n == 1);
const tablas = (await q("SHOW TABLES")).map((t) => String(Object.values(t)[0]).toLowerCase());
check("la tabla de subnotas existe y la de adjudicaciones por rubro (vacía) se fue", tablas.includes("subnotas") && !tablas.includes("adjudicaciones"), tablas.join(","));
check("la nota tiene sus fechas nuevas", !!(await tipo("notas_pedido", "enviada_at")) && !!(await tipo("notas_pedido", "cerrada_at")));

// La nota que estaba pendiente de Control de Gestión llega "enviada" sin
// subnotas: al abrirla, Compras la ve dividida.
const API = `http://localhost:${PUERTO}/api`;
const login = await (await fetch(`${API}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "compras@prueba.com", password: CLAVE }) })).json();
const sub = await (await fetch(`${API}/notas-pedido/2/subnotas`, { headers: { Authorization: `Bearer ${login.token}` } })).json();
check("la nota que esperaba a Control de Gestión, al abrirla, queda dividida en subnotas con sus proveedores",
  sub.subnotas?.length === 2 && sub.subnotas[0].codigo === "NP-2026-0002-1" && sub.subnotas[0].proveedores.length === 1 && sub.sin_subnota?.length === 0, JSON.stringify(sub).slice(0, 600));
uno.hijo.kill();

console.log("\n── Segundo arranque");
await new Promise((r) => setTimeout(r, 500));
const dos = await arrancar();
check("arranca otra vez sin tocar nada (la migración no se repite)", dos.arranco && !/Aplicando/.test(dos.salida), dos.salida.slice(-800));
dos.hijo.kill();
const [meta] = await q("SELECT COUNT(*) n FROM sequelizemeta WHERE name LIKE '2026120201%'");
check("y la migración quedó anotada una sola vez", Number(meta.n) === 1);

// Correrla dos veces seguidas (como si la anotación se hubiera perdido) tampoco rompe nada.
const { up } = await import("../migrations/2026120201-circuito-con-subnotas.mjs");
const { sequelize } = await import("../database.js");
const Sequelize = (await import("sequelize")).Sequelize;
let otraVez = true;
try { await up({ queryInterface: sequelize.getQueryInterface(), Sequelize }); } catch (e) { otraVez = e.message; }
check("correr la migración otra vez sobre la base ya migrada no hace nada", otraVez === true, String(otraVez));
await sequelize.close();

await db.end();
console.log(`\n${ok} pasaron, ${fail} fallaron`);
process.exit(fail ? 1 : 0);
