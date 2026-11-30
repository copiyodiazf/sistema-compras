// El circuito entero del Sistema de Compras, contra su propio servidor y una
// base de prueba recién creada (pruebas/correr.mjs), con un Costos de mentira
// que comparte proveedores.
//
// Lo que más importa:
//   - cada rol hace lo suyo y nada más (y los roles de Costos no existen acá);
//   - las obras son de Compras: las dan de alta el administrador y el jefe de
//     obra; una cerrada no recibe pedidos; una con notas no se borra;
//   - la nota recorre borrador → control de gestión → aprobada → cotizada →
//     adjudicada;
//   - lo que se comparte con Costos va solo con la clave entre sistemas.
import bcrypt from "bcryptjs";
import { sequelize } from "../database.js";
import Usuario from "../models/Usuario.js";

const API = process.env.API_BASE;
const COSTOS = process.env.COSTOS_FALSO;
const CLAVE = process.env.CLAVE_ENTRE_SISTEMAS;
const WEBHOOK = process.env.ULTRAMSG_WEBHOOK_TOKEN;

let ok = 0, fail = 0;
const check = (n, c, d = "") => { if (c) { console.log(`  ✅ ${n}`); ok++; } else { console.log(`  ❌ ${n} ${d}`); fail++; } };
const pedir = async (m, ruta, body, tk, cabeceras = {}) => {
  const r = await fetch(API + ruta, {
    method: m, headers: { ...(tk ? { Authorization: `Bearer ${tk}` } : {}), "Content-Type": "application/json", ...cabeceras },
    body: body ? JSON.stringify(body) : undefined,
  });
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, data: d };
};
const costos = (datos) => fetch(`${COSTOS}/control`, { method: "POST", body: JSON.stringify(datos) });

// ── Usuarios de prueba (en la base de prueba, que se borra al final) ────────
await sequelize.sync();
const CLAVE_USUARIO = "clave-de-prueba-123";
const hash = await bcrypt.hash(CLAVE_USUARIO, 10);
const gente = { admin: "admin", jefe: "jefe_obra", jefe2: "jefe_obra", gestion: "control_gestion", compras: "compras" };
for (const [quien, rol] of Object.entries(gente)) {
  await Usuario.create({ nombre: `Prueba ${quien}`, email: `${quien}@prueba.com`, password: hash, rol });
}
await Usuario.create({ nombre: "De baja", email: "baja@prueba.com", password: hash, rol: "compras", activo: false });
await sequelize.close();

console.log("\n── Entrar");
const T = {};
for (const quien of Object.keys(gente)) {
  const r = await pedir("POST", "/auth/login", { email: `${quien}@prueba.com`, password: CLAVE_USUARIO });
  T[quien] = r.data?.token;
}
check("cada uno entra con su email y su contraseña", Object.values(T).every(Boolean));
check("con la contraseña mal, no", (await pedir("POST", "/auth/login", { email: "jefe@prueba.com", password: "otra-cosa-123" })).status === 400);
check("dado de baja, no", (await pedir("POST", "/auth/login", { email: "baja@prueba.com", password: CLAVE_USUARIO })).status === 403);

console.log("\n── Usuarios (solo el administrador, y solo roles de compras)");
check("el jefe de obra no ve los usuarios", (await pedir("GET", "/usuarios", null, T.jefe)).status === 403);
const opr = await pedir("POST", "/usuarios", { nombre: "Contadora", email: "conta@prueba.com", password: "provisoria-123", rol: "operator" }, T.admin);
check("no se puede crear un operador (es un rol de Costos)", opr.status === 400, JSON.stringify(opr));
const sinRol = await pedir("POST", "/usuarios", { nombre: "Sin rol", email: "sinrol@prueba.com", password: "provisoria-123" }, T.admin);
check("sin rol tampoco: hay que elegirlo", sinRol.status === 400);
const nuevo = await pedir("POST", "/usuarios", { nombre: "Compras Dos", email: "compras2@prueba.com", password: "provisoria-123", rol: "compras" }, T.admin);
check("un usuario de compras se da de alta", nuevo.status === 201, JSON.stringify(nuevo));
const aOperador = await pedir("PUT", `/usuarios/${nuevo.data?.id}/rol`, { rol: "viewer" }, T.admin);
check("ni se pasa a nadie a un rol de Costos", aOperador.status === 400);

console.log("\n── Las obras son de Compras");
const norte = await pedir("POST", "/obras", { nombre: "  Obra   Norte " }, T.jefe);
check("el jefe de obra da de alta una obra (con el nombre prolijo)", norte.status === 201 && norte.data?.nombre === "Obra Norte", JSON.stringify(norte));
const cerrada = await pedir("POST", "/obras", { nombre: "Obra Cerrada" }, T.admin);
check("el administrador también", cerrada.status === 201);
check("compras no da de alta obras", (await pedir("POST", "/obras", { nombre: "Otra" }, T.compras)).status === 403);
check("control de gestión tampoco", (await pedir("POST", "/obras", { nombre: "Otra" }, T.gestion)).status === 403);
check("sin nombre, no", (await pedir("POST", "/obras", { nombre: " " }, T.jefe)).status === 400);
check("con un nombre que ya está (sin importar mayúsculas), no", (await pedir("POST", "/obras", { nombre: "obra norte" }, T.jefe)).status === 409);
const OBRA = norte.data?.id, CERRADA = cerrada.data?.id;
check("se cierra", (await pedir("PUT", `/obras/${CERRADA}`, { activa: false }, T.jefe)).data?.activa === false);
const activas = await pedir("GET", "/obras", null, T.compras);
check("para pedir, solo las abiertas (y las ven todos)", activas.status === 200 && activas.data?.length === 1 && activas.data[0].id === OBRA, JSON.stringify(activas.data));
const todas = await pedir("GET", "/obras?todas=1", null, T.jefe);
check("con ?todas también las cerradas, con cuántas notas tiene cada una", todas.data?.length === 2 && todas.data.every((o) => o.notas === 0));
const renombre = await pedir("PUT", `/obras/${OBRA}`, { nombre: "Obra Norte - Etapa 1" }, T.jefe);
check("se corrige el nombre", renombre.data?.nombre === "Obra Norte - Etapa 1");
check("no se le pone el nombre de otra", (await pedir("PUT", `/obras/${OBRA}`, { nombre: "OBRA CERRADA" }, T.jefe)).status === 409);
check("sin sesión, las obras no se ven", (await pedir("GET", "/obras")).status === 401);
const errata = await pedir("POST", "/obras", { nombre: "Cargada por error" }, T.jefe);
check("el jefe de obra no borra", (await pedir("DELETE", `/obras/${errata.data?.id}`, null, T.jefe)).status === 403);
check("el administrador borra una sin notas", (await pedir("DELETE", `/obras/${errata.data?.id}`, null, T.admin)).status === 200);

console.log("\n── Proveedores");
const ahora = new Date().toISOString();
await costos({ proveedores: [{ nombre: "Corralón Prueba", cuit: "20123456786", telefono: "5493850000001", email: null, activo: true, updatedAt: ahora }] });
const sp = await pedir("POST", "/proveedores/sincronizar", null, T.compras);
check("compras trae los de Costos", sp.status === 200 && sp.data?.nuevos === 1, JSON.stringify(sp));
const lista = await pedir("GET", "/proveedores", null, T.gestion);
const corralon = (lista.data || []).find((p) => p.cuit === "20123456786");
check("control de gestión los ve", lista.status === 200 && !!corralon);
check("el jefe de obra no", (await pedir("GET", "/proveedores", null, T.jefe)).status === 403);
const sinCuit = await pedir("POST", "/proveedores", { nombre: "Ferretería sin CUIT", telefono: "5493850000002" }, T.compras);
check("compras da de alta uno sin CUIT", sinCuit.status === 201);
const malCuit = await pedir("POST", "/proveedores", { nombre: "CUIT malo", cuit: "20123456785" }, T.compras);
check("con el CUIT mal, no", malCuit.status === 400);
const rep = await pedir("POST", "/proveedores", { nombre: "Repetido", cuit: "20-12345678-6" }, T.compras);
check("con un CUIT que ya está, no", rep.status === 409);
const sinClave = await pedir("GET", "/proveedores/compartidos");
check("lo compartido no sale sin la clave entre sistemas", sinClave.status === 401);
const conClave = await pedir("GET", "/proveedores/compartidos", null, null, { "x-clave-sistemas": CLAVE });
check("con la clave sale, y solo los de CUIT", conClave.status === 200 && conClave.data?.length === 1 && conClave.data[0].cuit === "20123456786", JSON.stringify(conClave.data));

console.log("\n── Rubros y glosario");
const rubro = await pedir("POST", "/rubros", { nombre: "Áridos de prueba" }, T.admin);
check("el administrador crea un rubro", rubro.status === 201 || rubro.status === 200, JSON.stringify(rubro));
check("compras no", (await pedir("POST", "/rubros", { nombre: "Otro" }, T.compras)).status === 403);
const rubroId = rubro.data?.id;
const conRubro = await pedir("PUT", `/proveedores/${corralon?.id}`, { rubros: [rubroId] }, T.compras);
check("el proveedor queda con su rubro", conRubro.data?.proveedorRubros?.length === 1);

console.log("\n── La nota de pedido");
const items = [
  { rubro_id: rubroId, descripcion: "Arena gruesa", cantidad: 6, unidad: "m3" },
  { rubro_id: rubroId, descripcion: "Piedra 6-20", cantidad: 4, unidad: "m3" },
];
check("a una obra cerrada no se le piden materiales", (await pedir("POST", "/notas-pedido", { fecha: "2026-11-29", obra_id: CERRADA, items }, T.jefe)).status === 400);
check("a una que no existe tampoco", (await pedir("POST", "/notas-pedido", { fecha: "2026-11-29", obra_id: 999999, items }, T.jefe)).status === 400);
check("compras no crea notas", (await pedir("POST", "/notas-pedido", { fecha: "2026-11-29", obra_id: OBRA, items }, T.compras)).status === 403);
const nota = await pedir("POST", "/notas-pedido", { fecha: "2026-11-29", obra_id: OBRA, items }, T.jefe);
check("el jefe de obra la crea, numerada", nota.status === 201 && /^NP-\d{4}-\d{4}$/.test(nota.data?.numero || ""), JSON.stringify(nota.data));
const id = nota.data?.id;
check("el otro jefe de obra no la ve", (await pedir("GET", `/notas-pedido/${id}`, null, T.jefe2)).status === 403);
check("aprobarla en borrador, no", (await pedir("PUT", `/notas-pedido/${id}/aprobar`, {}, T.gestion)).status === 400);
const env = await pedir("PUT", `/notas-pedido/${id}/enviar`, {}, T.jefe);
check("la manda a control de gestión", env.status === 200 && env.data?.nota?.estado === "pendiente_gestion", JSON.stringify(env));
check("el jefe de obra no la aprueba", (await pedir("PUT", `/notas-pedido/${id}/aprobar`, {}, T.jefe)).status === 403);
check("control de gestión la ve entre las pendientes", ((await pedir("GET", "/notas-pedido?estado=pendiente_gestion", null, T.gestion)).data || []).some((n) => n.id === id));
const apr = await pedir("PUT", `/notas-pedido/${id}/aprobar`, { notas_gestion: "OK" }, T.gestion);
check("control de gestión la aprueba (y arma la solicitud para los proveedores del rubro)", apr.status === 200, JSON.stringify(apr));

console.log("\n── Cotización y cuadro comparativo");
const det = await pedir("GET", `/notas-pedido/${id}`, null, T.compras);
const [i1, i2] = det.data?.items || [];
const cot1 = await pedir("POST", `/cotizaciones/nota/${id}`, { proveedor_id: corralon?.id, items: [
  { nota_pedido_item_id: i1?.id, precio_unitario: 1000, total: 6000 }, { nota_pedido_item_id: i2?.id, precio_unitario: 2000, total: 8000 }] }, T.compras);
check("compras carga la cotización del proveedor", cot1.status === 201 || cot1.status === 200, JSON.stringify(cot1));
const cot2 = await pedir("POST", `/cotizaciones/nota/${id}`, { proveedor_id: sinCuit.data?.id, items: [
  { nota_pedido_item_id: i1?.id, precio_unitario: 900, total: 5400 }] }, T.compras);
check("y la de otro", cot2.status === 201 || cot2.status === 200);
check("control de gestión no carga cotizaciones", (await pedir("POST", `/cotizaciones/nota/${id}`, { proveedor_id: corralon?.id }, T.gestion)).status === 403);
const cuadro = await pedir("GET", `/cotizaciones/nota/${id}/cuadro`, null, T.gestion);
const arena = cuadro.data?.cuadro?.find((c) => c.descripcion === "Arena gruesa");
check("el cuadro marca el precio más bajo", arena?.precios?.find((p) => p.es_minimo)?.precio_unitario === 900, JSON.stringify(arena));
const adj = await pedir("PUT", `/cotizaciones/${cot1.data?.id}/adjudicar`, {}, T.compras);
check("compras adjudica", adj.status === 200);
const todasAprob = await pedir("GET", `/cotizaciones/todas-aprobadas?obra_id=${OBRA}`, null, T.compras);
check("la nota aparece en los cuadros de la obra", todasAprob.status === 200 && JSON.stringify(todasAprob.data).includes(nota.data?.numero));

console.log("\n── Una obra con notas");
const conNotas = await pedir("DELETE", `/obras/${OBRA}`, null, T.admin);
check("no se borra: se cierra", conNotas.status === 400 && /Cerrala/.test(conNotas.data?.message), JSON.stringify(conNotas));
check("y cuenta sus notas", (await pedir("GET", "/obras?todas=1", null, T.admin)).data?.find((o) => o.id === OBRA)?.notas === 1);

console.log("\n── El webhook de WhatsApp");
const sinToken = await fetch(API.replace(/\/api$/, "") + "/api/whatsapp/webhook", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data: { from: "5493850000001@c.us", type: "chat", body: "hola" } }) });
check("sin el token de UltraMsg no entra", sinToken.status === 401);
const conToken = await fetch(API.replace(/\/api$/, "") + `/api/whatsapp/webhook?token=${WEBHOOK}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data: { from: "5493859999999@c.us", type: "chat", body: "hola" } }) });
check("con el token, contesta (y lo de un desconocido se ignora)", conToken.status === 200);

console.log(`\n${ok} pasaron, ${fail} fallaron`);
process.exit(fail ? 1 : 0);
