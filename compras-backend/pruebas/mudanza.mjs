// La mudanza (scripts/traer-de-costos.mjs), contra una base de Costos de mentira
// armada acá con los casos que importan:
//   - una contadora (operador) que NO pasa, y un socio (admin) que hizo una nota
//     y pasa DADO DE BAJA y sin una contraseña que sirva;
//   - los de compras con su contraseña de siempre (el mismo hash);
//   - de las obras, solo las que tienen notas (las demás las crea Compras); una
//     borrada en Costos llega cerrada;
//   - renglones y cotizaciones de una nota que ya no existe: se dejan afuera;
//   - el ensayo no escribe; una segunda corrida sobre una base con datos se niega;
//     con --vaciar se puede repetir; la misma base de los dos lados, se niega.
import { spawnSync } from "child_process";
import mysql from "mysql2/promise";

let ok = 0, fail = 0;
const check = (n, c, d = "") => { if (c) { console.log(`  ✅ ${n}`); ok++; } else { console.log(`  ❌ ${n} ${d}`); fail++; } };

const BASE = process.env.DB_NAME;                 // la de prueba del corredor
const COSTOS_DB = `${BASE}_costos`, DESTINO = `${BASE}_mudanza`;
const raiz = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD };

const admin = await mysql.createConnection(raiz);
for (const b of [COSTOS_DB, DESTINO]) {
  await admin.query(`DROP DATABASE IF EXISTS \`${b}\``);
  await admin.query(`CREATE DATABASE \`${b}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
}

// Las tablas, con los modelos de Compras (son las mismas que tenían en Costos).
const crearTablas = (base) => spawnSync(process.execPath, ["--input-type=module", "-e",
  "const { sequelize } = await import('./database.js'); await import('./models/Associations.js'); await sequelize.sync(); await sequelize.close();"],
  { env: { ...process.env, DB_NAME: base }, encoding: "utf8" });
for (const b of [COSTOS_DB, DESTINO]) {
  const r = crearTablas(b);
  if (r.status !== 0) { console.log(r.stderr); process.exit(1); }
}

// Lo que Costos tiene de más en obras: el borrado "suave" y la plata.
const c = await mysql.createConnection({ ...raiz, database: COSTOS_DB });
await c.query("ALTER TABLE obras ADD COLUMN deletedAt DATETIME NULL, ADD COLUMN monto_total DECIMAL(15,2) NOT NULL DEFAULT 0");
// Y los estados de la nota del circuito con Control de Gestión (los de Compras
// cambiaron el 02/12/2026).
await c.query("ALTER TABLE notas_pedido MODIFY estado ENUM('borrador','pendiente_gestion','aprobada','rechazada') NOT NULL DEFAULT 'borrador'");
// Sin las claves foráneas para armar los datos: los huérfanos (renglones de una
// nota que ya no está) existen en Costos justamente porque allá no las había.
await c.query("SET FOREIGN_KEY_CHECKS = 0");
const hoy = "2026-11-29 10:00:00";
const hashJuan = "$2b$10$abcdefghijklmnopqrstuuJ0nH9bK7mW1pZ3xQ5vR8sT2yU4cE6dG";
await c.query(`INSERT INTO usuarios (id,nombre,email,password,rol,debe_cambiar_password,activo,createdAt,updatedAt) VALUES
  (1,'José Socio','jose@x.com','$2b$10$hashdejosehashdejosehashdejosehashdejosehashdejosexx','admin',0,1,'${hoy}','${hoy}'),
  (2,'Carla Contadora','carla@x.com','$2b$10$hashdecarla','operator',0,1,'${hoy}','${hoy}'),
  (3,'Juan Jefe','juan@x.com','${hashJuan}','jefe_obra',0,1,'${hoy}','${hoy}'),
  (4,'Ana Gestión','ana@x.com','$2b$10$hashdeana','control_gestion',0,1,'${hoy}','${hoy}'),
  (5,'Leo Compras','leo@x.com','$2b$10$hashdeleo','compras',1,1,'${hoy}','${hoy}'),
  (6,'Viejo Compras','viejo@x.com','$2b$10$hashdeviejo','compras',0,0,'${hoy}','${hoy}')`);
await c.query(`INSERT INTO obras (id,nombre,activa,deletedAt,monto_total,createdAt,updatedAt) VALUES
  (10,'Obra A',1,NULL,1000000,'${hoy}','${hoy}'), (11,'Obra B',1,'${hoy}',0,'${hoy}','${hoy}'), (12,'Obra C',0,NULL,0,'${hoy}','${hoy}')`);
await c.query(`INSERT INTO rubros (id,nombre,activo,createdAt,updatedAt) VALUES (1,'Áridos',1,'${hoy}','${hoy}')`);
await c.query(`INSERT INTO items_glosario (id,nombre,unidad,rubro_id,activo,createdAt,updatedAt) VALUES (1,'Arena gruesa','m3',1,1,'${hoy}','${hoy}')`);
await c.query(`INSERT INTO proveedores (id,nombre,cuit,telefono,email,activo,createdAt,updatedAt) VALUES
  (7,'Corralón','20123456786','5493850000001',NULL,1,'${hoy}','${hoy}'), (8,'Sin CUIT',NULL,NULL,NULL,1,'${hoy}','${hoy}')`);
await c.query(`INSERT INTO proveedores_rubros (id,proveedor_id,rubro_id) VALUES (1,7,1)`);
await c.query(`INSERT INTO notas_pedido (id,numero,fecha,obra_id,estado,creado_por_id,createdAt,updatedAt) VALUES
  (20,'NP-2026-0001','2026-11-01',10,'aprobada',3,'${hoy}','${hoy}'), (21,'NP-2026-0002','2026-11-02',11,'borrador',1,'${hoy}','${hoy}')`);
await c.query(`INSERT INTO notas_pedido_items (id,nota_pedido_id,rubro_id,descripcion,cantidad,unidad,createdAt,updatedAt) VALUES
  (30,20,1,'Arena gruesa',6,'m3','${hoy}','${hoy}'), (31,21,1,'Arena fina',2,'m3','${hoy}','${hoy}'), (32,99,1,'Huérfano',1,'u','${hoy}','${hoy}')`);
await c.query(`INSERT INTO cotizaciones (id,nota_pedido_id,proveedor_id,fecha,estado,auto_leida,tiene_iva,porcentaje_iva,createdAt,updatedAt) VALUES
  (40,20,7,'2026-11-03','adjudicada',0,0,21,'${hoy}','${hoy}'), (41,99,7,'2026-11-03','recibida',0,0,21,'${hoy}','${hoy}')`);
await c.query(`INSERT INTO cotizacion_items (id,cotizacion_id,nota_pedido_item_id,precio_unitario,total,createdAt,updatedAt) VALUES
  (50,40,30,1000,6000,'${hoy}','${hoy}'), (51,41,32,5,5,'${hoy}','${hoy}')`);
await c.end();

const traer = (...args) => spawnSync(process.execPath, ["scripts/traer-de-costos.mjs", ...args], {
  encoding: "utf8",
  env: { ...process.env, DB_NAME: DESTINO, COSTOS_DB_HOST: raiz.host, COSTOS_DB_PORT: String(raiz.port), COSTOS_DB_NAME: COSTOS_DB,
    COSTOS_DB_USER: raiz.user, COSTOS_DB_PASSWORD: raiz.password || "" },
});
const d = await mysql.createConnection({ ...raiz, database: DESTINO });
const cuantos = async (t) => Number((await d.query(`SELECT COUNT(*) n FROM \`${t}\``))[0][0].n);

console.log("\n── El ensayo");
const ensayo = traer();
check("termina bien", ensayo.status === 0, ensayo.stderr + ensayo.stdout.slice(-400));
check("dice lo que traería", /usuarios\s+5/.test(ensayo.stdout) && /ENSAYO/.test(ensayo.stdout), ensayo.stdout);
check("y no escribe nada", (await cuantos("usuarios")) === 0 && (await cuantos("notas_pedido")) === 0);

console.log("\n── Traerlo");
const r = traer("--aplicar");
check("termina bien y los controles cuadran", r.status === 0 && !/❌/.test(r.stdout), r.stderr + r.stdout.slice(-600));
const [us] = await d.query("SELECT id, rol, activo, password FROM usuarios ORDER BY id");
const u = Object.fromEntries(us.map((x) => [x.id, x]));
check("pasan los de compras (también el que estaba de baja)", u[3] && u[4] && u[5] && u[6] && !u[6].activo);
check("la contadora no pasa", !u[2]);
check("el socio que hizo una nota pasa de baja, como jefe de obra, para que la nota diga quién la hizo", u[1] && !u[1].activo && u[1].rol === "jefe_obra");
check("y sin la contraseña que tenía en Costos", u[1] && !String(u[1].password).startsWith("$2b$10$hashdejose"));
check("el de compras entra con la contraseña de siempre (el mismo hash)", u[3]?.password === hashJuan);
const [ob] = await d.query("SELECT id, activa FROM obras ORDER BY id");
const o = Object.fromEntries(ob.map((x) => [x.id, x]));
check("de las obras, solo las de las notas, con su número (la 12 no tiene notas)", Object.keys(o).join() === "10,11", JSON.stringify(ob));
check("la borrada en Costos llega cerrada", !o[11].activa);
check("la activa, activa", !!o[10].activa);
check("y después Compras da de alta las suyas: el número sigue después de los traídos",
  (await d.query("INSERT INTO obras (nombre, activa, createdAt, updatedAt) VALUES ('Nueva de Compras', 1, NOW(), NOW())"))[0].insertId > 11);
await d.query("DELETE FROM obras WHERE nombre = 'Nueva de Compras'");
check("notas, renglones, cotizaciones y precios, sin los huérfanos",
  (await cuantos("notas_pedido")) === 2 && (await cuantos("notas_pedido_items")) === 2 && (await cuantos("cotizaciones")) === 1 && (await cuantos("cotizacion_items")) === 1);
check("cada cotización sigue con su proveedor y su nota", (await d.query("SELECT COUNT(*) n FROM cotizaciones c JOIN proveedores p ON p.id = c.proveedor_id JOIN notas_pedido n ON n.id = c.nota_pedido_id"))[0][0].n == 1);
check("rubros, glosario y los rubros de cada proveedor", (await cuantos("rubros")) === 1 && (await cuantos("items_glosario")) === 1 && (await cuantos("proveedores_rubros")) === 1);
const [estados] = await d.query("SELECT id, estado FROM notas_pedido ORDER BY id");
check("la nota aprobada en Costos llega en cotización (el circuito nuevo no tiene Control de Gestión)",
  estados.find((x) => x.id === 20)?.estado === "en_cotizacion" && estados.find((x) => x.id === 21)?.estado === "borrador", JSON.stringify(estados));

console.log("\n── Repetirla");
const otra = traer("--aplicar");
check("sobre una base con datos, se niega", otra.status !== 0 && /ya tiene datos/.test(otra.stderr + otra.stdout));
const vaciar = traer("--aplicar", "--vaciar");
check("con --vaciar se puede repetir, y queda igual", vaciar.status === 0 && (await cuantos("usuarios")) === 5 && (await cuantos("notas_pedido")) === 2, vaciar.stderr);
const misma = spawnSync(process.execPath, ["scripts/traer-de-costos.mjs"], { encoding: "utf8",
  env: { ...process.env, DB_NAME: DESTINO, COSTOS_DB_HOST: raiz.host, COSTOS_DB_PORT: String(raiz.port), COSTOS_DB_NAME: DESTINO, COSTOS_DB_USER: raiz.user, COSTOS_DB_PASSWORD: raiz.password || "" } });
check("si las dos bases son la misma, se niega", misma.status !== 0 && /misma/.test(misma.stderr));

console.log("\n── Costos no se tocó");
const c2 = await mysql.createConnection({ ...raiz, database: COSTOS_DB });
const [[cc]] = await c2.query("SELECT (SELECT COUNT(*) FROM usuarios) u, (SELECT COUNT(*) FROM notas_pedido) n, (SELECT COUNT(*) FROM notas_pedido_items) i");
check("la base de Costos quedó como estaba", cc.u == 6 && cc.n == 2 && cc.i == 3, JSON.stringify(cc));
await c2.end();

await d.end();
for (const b of [COSTOS_DB, DESTINO]) await admin.query(`DROP DATABASE IF EXISTS \`${b}\``);
await admin.end();
console.log(`\n${ok} pasaron, ${fail} fallaron`);
process.exit(fail ? 1 : 0);
