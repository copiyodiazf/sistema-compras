// El circuito entero del Sistema de Compras, contra su propio servidor y una
// base de prueba recién creada (pruebas/correr.mjs).
//
// Lo que más importa:
//   - cada rol hace lo suyo y nada más (y los roles de Costos no existen acá);
//   - las obras son de Compras: las dan de alta el administrador y el jefe de
//     obra; una cerrada no recibe pedidos; una con notas no se borra;
//   - la nota recorre borrador → control de gestión → aprobada → cotizada →
//     adjudicada;
//   - con Costos no se comparte nada: ni obras ni proveedores.
import bcrypt from "bcryptjs";
import { sequelize } from "../database.js";
import Usuario from "../models/Usuario.js";

const API = process.env.API_BASE;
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
const alta = await pedir("POST", "/proveedores", { nombre: "Corralón Prueba", cuit: "20-12345678-6", telefono: "5493850000001" }, T.compras);
check("compras da de alta un proveedor con CUIT (se guarda sin guiones)", alta.status === 201 && alta.data?.cuit === "20123456786", JSON.stringify(alta.data));
check("control de gestión no da de alta proveedores", (await pedir("POST", "/proveedores", { nombre: "Otro" }, T.gestion)).status === 403);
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
// Con Costos no se comparten (sistemas totalmente distintos): no existe ni el
// listado para pasarle ni el botón para traerle.
check("no hay listado para compartir con Costos", (await pedir("GET", "/proveedores/compartidos", null, T.compras)).status === 404);
check("ni nada que traer de Costos", (await pedir("POST", "/proveedores/sincronizar", null, T.compras)).status === 404);

console.log("\n── Rubros y glosario");
const rubro = await pedir("POST", "/rubros", { nombre: "Áridos de prueba" }, T.admin);
check("el administrador crea un rubro", rubro.status === 201 || rubro.status === 200, JSON.stringify(rubro));
check("compras no", (await pedir("POST", "/rubros", { nombre: "Otro" }, T.compras)).status === 403);
const rubroId = rubro.data?.id;
const conRubro = await pedir("PUT", `/proveedores/${corralon?.id}`, { rubros: [rubroId] }, T.compras);
check("el proveedor queda con su rubro", conRubro.data?.proveedorRubros?.length === 1);
// Una nota con dos rubros, cada uno con su proveedor. El teléfono de la
// ferretería, escrito como lo carga una persona: WhatsApp lo trae como 549...
const rubro2 = await pedir("POST", "/rubros", { nombre: "Eléctricos de prueba" }, T.admin);
const rubro2Id = rubro2.data?.id;
const ferreteria = sinCuit.data;
await pedir("PUT", `/proveedores/${ferreteria?.id}`, { telefono: "+54 9 385 000-0002", rubros: [rubro2Id] }, T.compras);

console.log("\n── La nota de pedido");
const items = [
  { rubro_id: rubroId, descripcion: "Arena gruesa", cantidad: 6, unidad: "m3" },
  { rubro_id: rubroId, descripcion: "Piedra 6-20", cantidad: 4, unidad: "m3" },
  { rubro_id: rubro2Id, descripcion: "Cable 2,5 mm", cantidad: 100, unidad: "m" },
];
check("a una obra cerrada no se le piden materiales", (await pedir("POST", "/notas-pedido", { fecha: "2026-11-29", obra_id: CERRADA, items }, T.jefe)).status === 400);
check("a una que no existe tampoco", (await pedir("POST", "/notas-pedido", { fecha: "2026-11-29", obra_id: 999999, items }, T.jefe)).status === 400);
check("compras no crea notas", (await pedir("POST", "/notas-pedido", { fecha: "2026-11-29", obra_id: OBRA, items }, T.compras)).status === 403);
const nota = await pedir("POST", "/notas-pedido", { numero: "NP-1999-0001", fecha: "2026-11-29", obra_id: OBRA, items }, T.jefe);
check("el jefe de obra la crea, numerada", nota.status === 201 && /^NP-\d{4}-\d{4}$/.test(nota.data?.numero || ""), JSON.stringify(nota.data));
check("el número lo pone el servidor al guardar (el de la pantalla no se usa)", nota.data?.numero !== "NP-1999-0001");
const id = nota.data?.id;
check("el otro jefe de obra no la ve", (await pedir("GET", `/notas-pedido/${id}`, null, T.jefe2)).status === 403);
check("aprobarla en borrador, no", (await pedir("PUT", `/notas-pedido/${id}/aprobar`, {}, T.gestion)).status === 400);
const env = await pedir("PUT", `/notas-pedido/${id}/enviar`, {}, T.jefe);
check("la manda a control de gestión", env.status === 200 && env.data?.nota?.estado === "pendiente_gestion", JSON.stringify(env));
check("el jefe de obra no la aprueba", (await pedir("PUT", `/notas-pedido/${id}/aprobar`, {}, T.jefe)).status === 403);
check("control de gestión la ve entre las pendientes", ((await pedir("GET", "/notas-pedido?estado=pendiente_gestion", null, T.gestion)).data || []).some((n) => n.id === id));
const apr = await pedir("PUT", `/notas-pedido/${id}/aprobar`, { notas_gestion: "OK" }, T.gestion);
check("control de gestión la aprueba (y arma la solicitud para los proveedores del rubro)", apr.status === 200, JSON.stringify(apr));
// En las pruebas el WhatsApp no está configurado: la aprobación sale igual y
// dice a quién no le llegó, para reenviárselo.
check("la aprobación no se cae si el WhatsApp falla, y dice a quién no le llegó",
  apr.data?.nota?.estado === "aprobada" && apr.data?.pedidos?.fallidos?.length === 2 && /no está configurado/.test(apr.data?.message || ""), JSON.stringify(apr.data?.pedidos));

console.log("\n── El pedido de cotización espera la respuesta del proveedor");
const det = await pedir("GET", `/notas-pedido/${id}`, null, T.compras);
const [i1, i2, i3] = det.data?.items || [];
const pedidas = (await pedir("GET", `/cotizaciones/nota/${id}`, null, T.compras)).data || [];
const pendCorralon = pedidas.find((c) => c.proveedor_id === corralon?.id);
const pendFerreteria = pedidas.find((c) => c.proveedor_id === ferreteria?.id);
check("queda una cotización pendiente por cada proveedor de los rubros de la nota (antes ninguna: el WhatsApp no tenía dónde cargar)",
  pedidas.length === 2 && pendCorralon?.estado === "pendiente" && pendFerreteria?.estado === "pendiente", JSON.stringify(pedidas));
const webhook = (desde, texto) => fetch(API.replace(/\/api$/, "") + `/api/whatsapp/webhook?token=${WEBHOOK}`, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data: { from: `${desde}@c.us`, type: "chat", body: texto } }),
});
await webhook("5493850000001", "Te hago 10% de descuento pagando contado");
await webhook("5493850000002", "Entrega en 48 hs, pago a 30 días");
await new Promise((r) => setTimeout(r, 800));
const conObs = (await pedir("GET", `/cotizaciones/nota/${id}`, null, T.compras)).data || [];
check("lo que el proveedor contesta por WhatsApp llega a su cotización",
  /descuento/.test(conObs.find((c) => c.id === pendCorralon?.id)?.observaciones || ""), JSON.stringify(conObs.map((c) => c.observaciones)));
check("aunque su teléfono esté cargado con espacios y guiones",
  /48 hs/.test(conObs.find((c) => c.id === pendFerreteria?.id)?.observaciones || ""), JSON.stringify(conObs.map((c) => c.observaciones)));
check("reenviar el pedido: el jefe de obra no", (await pedir("POST", `/notas-pedido/${id}/reenviar-pedido`, {}, T.jefe)).status === 403);
const reenvio = await pedir("POST", `/notas-pedido/${id}/reenviar-pedido`, {}, T.compras);
check("compras lo reenvía a los que no contestaron", reenvio.status === 200 && reenvio.data?.pedidos?.fallidos?.length === 2, JSON.stringify(reenvio.data));

console.log("\n── Cotización y cuadro comparativo");
const cot1 = await pedir("POST", `/cotizaciones/nota/${id}`, { proveedor_id: corralon?.id, items: [
  { nota_pedido_item_id: i1?.id, precio_unitario: 1000, total: 6000 }, { nota_pedido_item_id: i2?.id, precio_unitario: 2000, total: 8000 }] }, T.compras);
check("compras carga la cotización del proveedor", cot1.status === 201 || cot1.status === 200, JSON.stringify(cot1));
check("completa la pendiente, no crea otra", cot1.data?.id === pendCorralon?.id && cot1.data?.estado === "recibida" && cot1.data?.actualizada === true, JSON.stringify(cot1.data));
const cot2 = await pedir("POST", `/cotizaciones/nota/${id}`, { proveedor_id: ferreteria?.id, items: [
  { nota_pedido_item_id: i1?.id, precio_unitario: 900, total: 5400 }, { nota_pedido_item_id: i3?.id, precio_unitario: 500, total: 50000 }] }, T.compras);
check("y la de otro", cot2.status === 201 || cot2.status === 200);
check("control de gestión no carga cotizaciones", (await pedir("POST", `/cotizaciones/nota/${id}`, { proveedor_id: corralon?.id }, T.gestion)).status === 403);
check("un precio de un renglón que no es de la nota, no",
  (await pedir("POST", `/cotizaciones/nota/${id}`, { proveedor_id: corralon?.id, items: [{ nota_pedido_item_id: 999999, precio_unitario: 1 }] }, T.compras)).status === 400);
check("un proveedor que no existe, no",
  (await pedir("POST", `/cotizaciones/nota/${id}`, { proveedor_id: 999999, items: [] }, T.compras)).status === 400);
const corrige = await pedir("PUT", `/cotizaciones/${cot2.data?.id}`, { estado: "adjudicada", nota_pedido_id: 999999, observaciones: "Corregida",
  items: [{ nota_pedido_item_id: i1?.id, precio_unitario: 900, total: 5400 }, { nota_pedido_item_id: i3?.id, precio_unitario: 500, total: 50000 }] }, T.compras);
check("corregir una cotización no la pasa a otra nota ni la adjudica por la ventana",
  corrige.status === 200 && corrige.data?.estado === "recibida" && corrige.data?.nota_pedido_id === id && corrige.data?.observaciones === "Corregida", JSON.stringify(corrige.data));
const cuadro = await pedir("GET", `/cotizaciones/nota/${id}/cuadro`, null, T.gestion);
const arena = cuadro.data?.cuadro?.find((c) => c.descripcion === "Arena gruesa");
check("el cuadro marca el precio más bajo", arena?.precios?.find((p) => p.es_minimo)?.precio_unitario === 900, JSON.stringify(arena));

// Antes cada guardado creaba otra cotización: el proveedor salía dos veces y
// el cuadro podía seguir mostrando el precio viejo.
const otraVez = await pedir("POST", `/cotizaciones/nota/${id}`, { proveedor_id: corralon?.id, items: [{ nota_pedido_item_id: i1?.id, precio_unitario: 1100, total: 6600 }] }, T.compras);
const deCorralon = ((await pedir("GET", `/cotizaciones/nota/${id}`, null, T.compras)).data || []).filter((c) => c.proveedor_id === corralon?.id);
const arena2 = (await pedir("GET", `/cotizaciones/nota/${id}/cuadro`, null, T.gestion)).data?.cuadro?.find((c) => c.descripcion === "Arena gruesa");
check("guardar los precios otra vez corrige la misma cotización (no crea otra)",
  otraVez.status === 200 && deCorralon.length === 1 && deCorralon[0].items.length === 2, JSON.stringify(deCorralon));
check("y el cuadro muestra el precio nuevo", arena2?.precios?.find((p) => p.proveedor_id === corralon?.id)?.precio_unitario === 1100, JSON.stringify(arena2));

console.log("\n── Cada rubro se adjudica por separado");
check("no se adjudica un rubro que el proveedor no cotizó",
  (await pedir("PUT", `/cotizaciones/${cot1.data?.id}/adjudicar`, { rubro_id: rubro2Id }, T.compras)).status === 400);
const adj = await pedir("PUT", `/cotizaciones/${cot1.data?.id}/adjudicar`, { rubro_id: rubroId }, T.compras);
check("compras adjudica", adj.status === 200);
const adj2 = await pedir("PUT", `/cotizaciones/${cot2.data?.id}/adjudicar`, { rubro_id: rubro2Id }, T.compras);
check("y el otro rubro a otro proveedor", adj2.status === 200, JSON.stringify(adj2.data));
const todasAprob = await pedir("GET", `/cotizaciones/todas-aprobadas?obra_id=${OBRA}`, null, T.compras);
check("la nota aparece en los cuadros de la obra", todasAprob.status === 200 && JSON.stringify(todasAprob.data).includes(nota.data?.numero));
const cuadroNota = (todasAprob.data || []).find((n) => n.nota_id === id);
const adjDe = (rubro) => (cuadroNota?.rubros?.find((r) => r.rubro_id === rubro)?.proveedores || []).filter((p) => p.adjudicado).map((p) => p.id);
check("adjudicar el segundo rubro no le saca el primero (antes había una sola adjudicación por nota)",
  JSON.stringify(adjDe(rubroId)) === JSON.stringify([corralon?.id]) && JSON.stringify(adjDe(rubro2Id)) === JSON.stringify([ferreteria?.id]), JSON.stringify(cuadroNota?.rubros));
check("y ninguno queda esperando respuesta", Array.isArray(cuadroNota?.esperando) && cuadroNota.esperando.length === 0);
await pedir("PUT", `/cotizaciones/${cot1.data?.id}/adjudicar`, {}, T.compras);
const cuadroUno = (await pedir("GET", `/cotizaciones/nota/${id}/cuadro`, null, T.gestion)).data?.cuadro || [];
const adjudicadoEn = (desc) => cuadroUno.find((c) => c.descripcion === desc)?.precios?.find((p) => p.adjudicada)?.proveedor_id;
check("adjudicar sin rubro es todo lo que ese proveedor cotizó, y nada más",
  adjudicadoEn("Arena gruesa") === corralon?.id && adjudicadoEn("Cable 2,5 mm") === ferreteria?.id, JSON.stringify(cuadroUno));

console.log("\n── Importar un presupuesto");
const sinRubro = await pedir("POST", `/cotizaciones/nota/${id}/confirmar-importacion`, { proveedor_id: corralon?.id, items: [{ nota_pedido_item_id: i2?.id, precio_unitario: 2100, total: 8400 }],
  items_nuevos: [{ descripcion: "Cemento extra", cantidad: 10, unidad: "bolsa", rubro_id: 999999, precio_unitario: 9000 }] }, T.compras);
const tras = await pedir("GET", `/notas-pedido/${id}`, null, T.compras);
const piedra = ((await pedir("GET", `/cotizaciones/nota/${id}`, null, T.compras)).data || []).find((c) => c.proveedor_id === corralon?.id)?.items?.find((x) => x.nota_pedido_item_id === i2?.id);
check("con un artículo nuevo sin rubro válido no guarda nada a medias",
  sinRubro.status === 400 && tras.data?.items?.length === 3 && Number(piedra?.precio_unitario) === 2000, JSON.stringify({ s: sinRubro.status, n: tras.data?.items?.length, p: piedra?.precio_unitario }));
const imp = await pedir("POST", `/cotizaciones/nota/${id}/confirmar-importacion`, { proveedor_id: corralon?.id, tiene_iva: true, items: [{ nota_pedido_item_id: i2?.id, precio_unitario: 2100, total: 8400 }],
  items_nuevos: [{ descripcion: "Cemento extra", cantidad: 10, unidad: "bolsa", rubro_id: rubroId, precio_unitario: 9000 }] }, T.compras);
const tras2 = await pedir("GET", `/notas-pedido/${id}`, null, T.compras);
const cemento = tras2.data?.items?.find((x) => x.descripcion === "Cemento extra");
check("importar completa la cotización que el proveedor ya tenía", imp.status === 200 && imp.data?.id === cot1.data?.id && imp.data?.renglones_nuevos === 1, JSON.stringify(imp.data));
check("el artículo nuevo queda en la nota, marcado como agregado después de aprobarla", /no estaba en la nota aprobada/.test(cemento?.observaciones || ""), JSON.stringify(cemento));

console.log("\n── El número de la nota");
const sur = await pedir("POST", "/obras", { nombre: "Obra Sur" }, T.jefe);
const nA = await pedir("POST", "/notas-pedido", { numero: nota.data?.numero, fecha: "2026-11-30", obra_id: sur.data?.id, items }, T.jefe);
const nB = await pedir("POST", "/notas-pedido", { numero: nota.data?.numero, fecha: "2026-11-30", obra_id: sur.data?.id, items }, T.jefe);
const numeros = new Set([nota.data?.numero, nA.data?.numero, nB.data?.numero]);
check("dos notas pedidas con el mismo número salen con números distintos", nA.status === 201 && nB.status === 201 && numeros.size === 3, JSON.stringify([...numeros]));
check("el jefe de obra no cambia el número", (await pedir("PUT", `/notas-pedido/${nA.data?.id}`, { numero: "NP-2026-9999" }, T.jefe)).status === 403);
check("el administrador no le pone el de otra", (await pedir("PUT", `/notas-pedido/${nA.data?.id}`, { numero: nota.data?.numero }, T.admin)).status === 409);
check("editarla mandando el mismo número, sí", (await pedir("PUT", `/notas-pedido/${nA.data?.id}`, { numero: nA.data?.numero, fecha: "2026-11-30" }, T.jefe)).status === 200);
check("no se pasa a una obra cerrada", (await pedir("PUT", `/notas-pedido/${nA.data?.id}`, { obra_id: CERRADA }, T.jefe)).status === 400);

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
