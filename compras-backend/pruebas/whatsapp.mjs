// El WhatsApp de Meta y la lectura con IA, contra un Meta y una IA de mentira
// (pruebas/simuladores.mjs). El servidor de esta suite tiene Meta configurado
// (pruebas/correr.mjs), apuntando al simulador.
//
//   - autorizar: sale una plantilla por subnota y proveedor, con el PDF subido
//     a Meta; uno que falla (o sin teléfono) no corta a los demás;
//   - el webhook: la verificación de Meta (GET) y la firma de cada aviso;
//   - un documento que llega se baja de Meta y lo lee la IA;
//   - un proveedor con dos subnotas abiertas: sin código se reparte por
//     renglón; con el código, va a esa;
//   - si Haiku no puede, relee Sonnet;
//   - el pedido de mejora sale con su plantilla y la respuesta abre la ronda 2.
import bcrypt from "bcryptjs";
import { sequelize } from "../database.js";
import Usuario from "../models/Usuario.js";
import { simuladorIA, simuladorMeta, lectura, precio, presupuesto, avisoDeMeta, firmar, MARCA_IA } from "./simuladores.mjs";

const API = process.env.API_BASE;
const SECRETO = process.env.WHATSAPP_APP_SECRET;
const ia = await simuladorIA(Number(process.env.SIMULADOR_IA_PUERTO));
const meta = await simuladorMeta(Number(process.env.SIMULADOR_META_PUERTO), { token: process.env.WHATSAPP_TOKEN });

let ok = 0, fail = 0;
const check = (n, c, d = "") => { if (c) { console.log(`  ✅ ${n}`); ok++; } else { console.log(`  ❌ ${n} ${d}`); fail++; } };
const corto = (x) => JSON.stringify(x)?.slice(0, 700);
const pedir = async (m, ruta, body, tk) => {
  const r = await fetch(API + ruta, {
    method: m, headers: { ...(tk ? { Authorization: `Bearer ${tk}` } : {}), "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, data: d };
};
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
/** Espera hasta que se cumpla (lo que llega por el webhook se procesa aparte). */
async function hasta(cond, ms = 8000) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) { if (await cond()) return true; await esperar(150); }
  return false;
}
/** Le avisa al webhook como Meta, con la firma. */
const aviso = (cuerpo, firma = undefined) => {
  const texto = JSON.stringify(cuerpo);
  return fetch(API + "/whatsapp/meta", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(firma === null ? {} : { "X-Hub-Signature-256": firma ?? firmar(texto, SECRETO) }) },
    body: texto,
  });
};

await sequelize.sync();
const hash = await bcrypt.hash("clave-de-prueba-123", 10);
for (const [quien, rol] of Object.entries({ admin: "admin", jefe: "jefe_obra", compras: "compras" })) {
  await Usuario.create({ nombre: `Prueba ${quien}`, email: `${quien}@prueba.com`, password: hash, rol });
}
await sequelize.close();
const T = {};
for (const quien of ["admin", "jefe", "compras"]) T[quien] = (await pedir("POST", "/auth/login", { email: `${quien}@prueba.com`, password: "clave-de-prueba-123" })).data?.token;
const OBRA = (await pedir("POST", "/obras", { nombre: "Obra Meta" }, T.jefe)).data?.id;

console.log("\n── El webhook de Meta");
const ok1 = await fetch(API + "/whatsapp/meta?hub.mode=subscribe&hub.verify_token=palabra-de-prueba&hub.challenge=4242");
check("Meta verifica el webhook con la palabra correcta y recibe su número", ok1.status === 200 && (await ok1.text()) === "4242");
check("con otra palabra, no", (await fetch(API + "/whatsapp/meta?hub.mode=subscribe&hub.verify_token=otra&hub.challenge=1")).status === 403);
check("sin firma, no entra", (await aviso(avisoDeMeta([{ from: "5493850000001", type: "text", text: { body: "hola" } }]), null)).status === 401);
check("con la firma mal, no entra", (await aviso(avisoDeMeta([{ from: "5493850000001", type: "text", text: { body: "hola" } }]), "sha256=" + "0".repeat(64))).status === 401);
check("firmado por Meta (con el secreto de la app), entra", (await aviso(avisoDeMeta([{ from: "5493859999999", type: "text", text: { body: "hola" } }]))).status === 200);

console.log("\n── Autorizar: los pedidos salen por Meta");
const RA = (await pedir("POST", "/rubros", { nombre: "Áridos" }, T.admin)).data?.id;
const RE = (await pedir("POST", "/rubros", { nombre: "Eléctricos" }, T.admin)).data?.id;
const prov = async (nombre, telefono, rubros) => (await pedir("POST", "/proveedores", { nombre, telefono, rubros }, T.compras)).data;
const corralon = await prov("Corralón Meta", "5493850000001", [RA, RE]);
const ferreteria = await prov("Ferretería Meta", "+54 9 385 000-0002", [RE]);
const falla = await prov("Falla Meta", "5493850000009", [RA]);
const sinTel = await prov("Sin Teléfono Meta", null, [RA]);
meta.fallarA.add("5493850000009");

const nota = (await pedir("POST", "/notas-pedido", { fecha: "2026-12-02", obra_id: OBRA, items: [
  { rubro_id: RA, descripcion: "Arena", cantidad: 6, unidad: "m3" },
  { rubro_id: RA, descripcion: "Piedra", cantidad: 4, unidad: "m3" },
  { rubro_id: RE, descripcion: "Cable", cantidad: 100, unidad: "m" },
] }, T.jefe)).data;
await pedir("PUT", `/notas-pedido/${nota?.id}/enviar`, {}, T.jefe);
const NUM = nota?.numero;
const aut = await pedir("PUT", `/notas-pedido/${nota?.id}/autorizar`, {}, T.compras);
const p = aut.data?.pedidos || {};
check("la nota se autoriza", aut.status === 200 && aut.data?.nota?.estado === "en_cotizacion", corto(aut));
check("salen por WhatsApp los que pueden (3) y ninguno queda para mandar a mano",
  p.enviados?.length === 3 && !p.a_mano?.length && p.enviados.every((e) => e.via === "meta"), corto(p));
const fallo = p.fallidos?.find((f) => f.proveedor === "Falla Meta");
check("uno que falla no corta a los demás, y dice por qué (en castellano)", p.fallidos?.length === 2 && /no tiene WhatsApp/.test(fallo?.motivo || ""), corto(p.fallidos));
check("el que no tiene teléfono también queda dicho", /no tiene teléfono/.test(p.fallidos?.find((f) => f.proveedor === "Sin Teléfono Meta")?.motivo || ""));
check("y con el link para mandárselo a mano", /^https:\/\/wa\.me\/5493850000009\?text=/.test(fallo?.link || ""));
const plantillas = meta.mensajes.filter((m) => m.type === "template");
const deCorralon = plantillas.find((m) => m.to === "5493850000001");
check("como plantilla aprobada, en es_AR, al número normalizado",
  deCorralon?.template?.name === "pedido_cotizacion" && deCorralon?.template?.language?.code === "es_AR", corto(deCorralon));
const cabecera = deCorralon?.template?.components?.find((c) => c.type === "header")?.parameters?.[0];
const datos = deCorralon?.template?.components?.find((c) => c.type === "body")?.parameters?.map((x) => x.text);
check("con el PDF de la subnota en el encabezado (subido a Meta) y su nombre con el código",
  cabecera?.type === "document" && /^media-/.test(cabecera?.document?.id || "") && new RegExp(`^Pedido_${NUM}-\\d\\.pdf$`).test(cabecera?.document?.filename || ""), corto(cabecera));
check("y los datos: proveedor, empresa, código de la subnota y obra",
  datos?.[0] === "Corralón Meta" && datos?.[2]?.startsWith(`${NUM}-`) && datos?.[3] === "Obra Meta", corto(datos));
check("cada PDF se subió a Meta", meta.subidos.length === 4 && meta.subidos.every((s) => s.tienePdf && /multipart/.test(s.tipo)), corto(meta.subidos));
check("la ferretería, cargada con espacios y guiones, recibe en 549...", plantillas.some((m) => m.to === "5493850000002"));
const vista = (await pedir("GET", `/notas-pedido/${nota?.id}/subnotas`, null, T.compras)).data;
const S1 = vista?.subnotas?.[0], S2 = vista?.subnotas?.[1];
const cot = (s, provId) => s?.proveedores?.find((x) => x.proveedor_id === provId);
check("cada pedido guarda que salió, cuándo y el id del mensaje",
  cot(S1, corralon?.id)?.envio_estado === "enviado" && cot(S1, corralon?.id)?.envio_via === "meta" && !!cot(S1, corralon?.id)?.envio_fecha && cot(S1, falla?.id)?.envio_estado === "fallo", corto(S1?.proveedores));
const C1 = cot(S1, corralon?.id)?.cotizacion_id, C2 = cot(S2, corralon?.id)?.cotizacion_id;
const CF = cot(S2, ferreteria?.id)?.cotizacion_id, CX = cot(S1, falla?.id)?.cotizacion_id;
const leer = async (id) => (await pedir("GET", `/cotizaciones/${id}`, null, T.compras)).data;

console.log("\n── Meta avisa que un mensaje no se entregó");
const idFer = (await leer(CF))?.envio_mensaje_id;
await aviso(avisoDeMeta([], [{ id: idFer, status: "failed", recipient_id: "5493850000002", errors: [{ code: 131026, title: "Message undeliverable" }] }]));
check("queda como falló, con el motivo", await hasta(async () => (await leer(CF))?.envio_estado === "fallo") && /no tiene WhatsApp/.test((await leer(CF))?.envio_motivo || ""));
const re = await pedir("POST", `/notas-pedido/${nota?.id}/reenviar-pedido`, { cotizacion_id: CF }, T.compras);
check("se le reenvía y sale", re.status === 200 && re.data?.pedidos?.enviados?.length === 1 && (await leer(CF))?.envio_estado === "enviado", corto(re.data));

console.log("\n── Un proveedor manda su presupuesto en PDF");
const desdeIA = ia.pedidos.length;
meta.medios.set("doc-ferreteria", { mime: "application/pdf", buffer: presupuesto(lectura({
  iva: "discriminado", precios: [precio(S2?.items?.[0]?.id, "600", "60000", 100)],
  forma_pago: "Contado", plazo_entrega: "Inmediata", confianza: "alta",
})) });
const r1 = await aviso(avisoDeMeta([{ from: "5493850000002", type: "document", document: { id: "doc-ferreteria", mime_type: "application/pdf", filename: "presupuesto.pdf", caption: "Ahí va" } }]));
check("el webhook contesta enseguida", r1.status === 200);
check("el documento se baja de Meta, lo lee la IA y queda en su cotización", await hasta(async () => (await leer(CF))?.estado === "recibida"), corto(await leer(CF)));
const lf = await leer(CF);
check("con el precio (IVA discriminado: tal cual), la forma de pago y la entrega",
  Number(lf?.items?.[0]?.precio_unitario) === 600 && lf?.forma_pago === "Contado" && lf?.plazo_entrega === "Inmediata" && lf?.iva_condicion === "discriminado" && lf?.auto_leida === true, corto(lf));
check("con Haiku alcanzó (confianza alta: una sola lectura)", lf?.lectura_modelo === "claude-haiku-5-5" && ia.pedidos.length - desdeIA === 1, corto(ia.pedidos.slice(desdeIA).map((x) => x.cuerpo.model)));
check("Meta siempre recibió el token", meta.estado.sinAutorizacion === 0);
check("la leyenda del mensaje queda en las observaciones", /Ahí va/.test(lf?.observaciones || ""));

console.log("\n── Un proveedor con dos subnotas abiertas");
const ARENA = S1?.items?.find((i) => i.descripcion === "Arena")?.id, CABLE = S2?.items?.[0]?.id;
const desde2 = ia.pedidos.length;
meta.medios.set("doc-corralon", { mime: "application/pdf", buffer: presupuesto(lectura({
  iva: "incluido", precios: [precio(ARENA, "1210", "7260", 6), precio(CABLE, "605", "60500", 100)],
  forma_pago: "Cheque a 30 días", total_final_texto: "60000", total_final_incluye_iva: true,
})) });
await aviso(avisoDeMeta([{ from: "5493850000001", type: "document", document: { id: "doc-corralon", mime_type: "application/pdf" } }]));
check("sin código, cada precio va a la subnota de su renglón",
  await hasta(async () => (await leer(C1))?.estado === "recibida" && (await leer(C2))?.estado === "recibida"), corto([(await leer(C1))?.estado, (await leer(C2))?.estado]));
const [l1, l2] = [await leer(C1), await leer(C2)];
check("arena en la de áridos y cable en la de eléctricos",
  l1?.items?.length === 1 && Number(l1.items[0].nota_pedido_item_id) === ARENA && Number(l1.items[0].precio_unitario) === 1000 &&
  l2?.items?.length === 1 && Number(l2.items[0].nota_pedido_item_id) === CABLE && Number(l2.items[0].precio_unitario) === 500, corto([l1?.items, l2?.items]));
check("la forma de pago va a las dos; el total final no (no se sabe de qué parte es)",
  l1?.forma_pago === "Cheque a 30 días" && l2?.forma_pago === "Cheque a 30 días" && l1?.total_final === null && l2?.total_final === null && /varios pedidos/.test(l1?.observaciones || ""), corto([l1?.total_final, l2?.total_final, l1?.observaciones]));
const pedidoIA = ia.pedidos[desde2]?.cuerpo;
const textoIA = JSON.stringify(pedidoIA?.messages);
check("a la IA se le pasaron los renglones de las dos y los dos códigos", textoIA.includes(`renglon_id ${ARENA}`) && textoIA.includes(`renglon_id ${CABLE}`) && textoIA.includes(`${NUM}-1`) && textoIA.includes(`${NUM}-2`));
const marca = MARCA_IA + JSON.stringify(lectura({ total_final_texto: "7000", total_final_incluye_iva: true }));
await aviso(avisoDeMeta([{ from: "5493850000001", type: "text", text: { body: `Por el ${NUM}-1, con el descuento te queda en $7000 ${marca}` } }]));
check("con el código en el mensaje, el total va solo a esa subnota",
  await hasta(async () => Number((await leer(C1))?.total_final) === 7000) && (await leer(C2))?.total_final === null, corto([(await leer(C1))?.total_final, (await leer(C2))?.total_final]));

const c1 = (await pedir("GET", `/cotizaciones/nota/${nota?.id}/cuadros`, null, T.compras)).data?.subnotas?.find((s) => s.id === S1?.id)?.proveedores?.find((x) => x.cotizacion_id === C1);
check("un total final con renglones sin cotizar no cuenta como que cotizó todo (no gana por incompleto)",
  c1?.completa === false && c1?.renglones_cotizados === 1 && c1?.renglones_total === 2 && c1?.para_comparar === 7000, corto(c1));

console.log("\n── Si Haiku no puede, relee Sonnet");
const desde3 = ia.pedidos.length;
meta.medios.set("img-falla", { mime: "image/jpeg", buffer: presupuesto({ haiku: "JSON_ROTO", sonnet: lectura({ precios: [precio(ARENA, "1100", "6600", 6)], iva: "discriminado", confianza: "media" }) }) });
await aviso(avisoDeMeta([{ from: "5493850000009", type: "image", image: { id: "img-falla", mime_type: "image/jpeg" } }]));
check("una foto que Haiku devuelve con un JSON roto la relee Sonnet y se guarda",
  await hasta(async () => (await leer(CX))?.estado === "recibida") && (await leer(CX))?.lectura_modelo === "claude-sonnet-5-5", corto(await leer(CX)));
check("las dos lecturas, en ese orden", JSON.stringify(ia.pedidos.slice(desde3).map((x) => x.cuerpo.model)) === JSON.stringify(["claude-haiku-5-5", "claude-sonnet-5-5"]));
check("y el proveedor al que no le había llegado el pedido igual puede contestar", Number((await leer(CX))?.items?.[0]?.precio_unitario) === 1100);
await aviso(avisoDeMeta([{ from: "5493850000002", type: "audio", audio: { id: "x" } }]));
check("un audio no se lee y no rompe nada", (await pedir("GET", `/cotizaciones/${CF}`, null, T.compras)).status === 200);

console.log("\n── El pedido de mejora sale por Meta");
const antes = meta.mensajes.length;
const sug = (await pedir("GET", `/cotizaciones/${CF}/mejora`, null, T.compras)).data;
const mej = await pedir("POST", `/cotizaciones/${CF}/pedir-mejora`, { texto: sug?.texto_con_mejor }, T.compras);
const m = meta.mensajes[antes];
check("con la plantilla de recotización y el texto editado como dato", mej.status === 200 && mej.data?.envio?.resultado === "enviado" &&
  m?.template?.name === "pedido_mejora" && m?.template?.components?.[0]?.parameters?.[3]?.text === sug?.texto_con_mejor, corto([mej.data, m]));
check("sin nombrar al otro proveedor", !/Corral/.test(m?.template?.components?.[0]?.parameters?.[3]?.text || "x"));
const marca2 = MARCA_IA + JSON.stringify(lectura({ precios: [{ ...precio(CABLE, "550", "55000", 100) }], iva: "discriminado" }));
await aviso(avisoDeMeta([{ from: "5493850000002", type: "text", text: { body: `Bueno, te lo dejo a $550 el metro ${marca2}` } }]));
check("la respuesta llega a la cotización que estaba recotizando: ronda 2, recibida",
  await hasta(async () => (await leer(CF))?.estado === "recibida" && Number((await leer(CF))?.items?.[0]?.precio_unitario) === 550), corto(await leer(CF)));
const cuadro = (await pedir("GET", `/cotizaciones/nota/${nota?.id}/cuadros`, null, T.compras)).data;
const fer = cuadro?.subnotas?.find((s) => s.id === S2?.id)?.proveedores?.find((x) => x.cotizacion_id === CF);
check("y el cuadro muestra que bajó (ronda 2)", fer?.ronda === 2 && fer?.cambio?.antes === 72600 && fer?.cambio?.ahora === 66550, corto(fer?.cambio));

console.log("\n── Contesta otro teléfono del mismo proveedor (15/12/2026)");
const conDos = await pedir("PUT", `/proveedores/${corralon?.id}`, { contactos: [
  { nombre: "Gimena", telefono: "5493850000001", principal: true }, { nombre: "Analía", telefono: "+54 9 385 000-0077" },
] }, T.compras);
check("el corralón queda con dos teléfonos y el principal sigue siendo el mismo", conDos.status === 200 && conDos.data?.telefono === "5493850000001" && conDos.data?.contactos?.length === 2, corto(conDos.data));
const marca3 = MARCA_IA + JSON.stringify(lectura({ total_final_texto: "6900", total_final_incluye_iva: true }));
await aviso(avisoDeMeta([{ from: "5493850000077", type: "text", text: { body: `Por el ${NUM}-1 te lo dejo en $6900 ${marca3}` } }]));
check("la respuesta desde el otro teléfono se reconoce como del corralón y va a su cotización",
  await hasta(async () => Number((await leer(C1))?.total_final) === 6900), corto(await leer(C1)));

ia.cerrar(); meta.cerrar();
console.log(`\n${ok} pasaron, ${fail} fallaron`);
process.exit(fail ? 1 : 0);
