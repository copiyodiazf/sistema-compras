// El pedido de cotización a los proveedores de cada rubro de una nota.
//
// Al aprobar una nota, a cada proveedor activo de sus rubros se le manda por
// WhatsApp un saludo y el PDF con lo que se pide. Revisión del 30/11/2026:
//
// - Se le deja una cotización "pendiente". Sin ella, cuando el proveedor
//   contestaba con su presupuesto (foto, PDF o planilla), el webhook buscaba una
//   cotización pendiente, no la encontraba y la respuesta se perdía: la lectura
//   automática de presupuestos nunca había funcionado (tampoco en Costos).
// - Un envío que falla no corta los demás ni deshace la aprobación. Antes iba
//   todo en el mismo paso: si fallaba a mitad, la nota quedaba aprobada, la
//   pantalla decía error, unos proveedores tenían el pedido y otros no, y no
//   había cómo reintentar. Ahora se devuelve a quién salió y a quién no, y se
//   puede reenviar (POST /notas-pedido/:id/reenviar-pedido).
import { Op } from "sequelize";
import Proveedor from "../models/Proveedor.js";
import ProveedorRubro from "../models/ProveedorRubro.js";
import Cotizacion from "../models/Cotizacion.js";
import { sendWhatsApp, sendWhatsAppDocument } from "../routes/whatsapp.js";
import { generarPdfSolicitud } from "./pdfSolicitud.js";
import { hoyArgentina } from "./fechas.js";

// La hora de Argentina: en Render el servidor está en UTC, y a las 17 de acá
// el saludo decía "Buenas noches".
function saludoSegunHora() {
  const h = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: "America/Argentina/Buenos_Aires" }).format(new Date()));
  if (h < 12) return "Buenos días";
  if (h < 20) return "Buenas tardes";
  return "Buenas noches";
}

function mensajeDeSaludo() {
  return (
    `${saludoSegunHora()}, solicitamos cotización de los siguientes materiales.\n` +
    `Por favor indicar además formas y plazos de pago.`
  );
}

/**
 * Los rubros de la nota, cada uno con sus renglones y sus proveedores activos.
 * `nota` viene con `items` (y su `rubro`).
 * @returns {Promise<Array<{ rubro_id, nombre, items, proveedores }>>}
 */
export async function rubrosConProveedores(nota) {
  const porRubro = new Map();
  for (const item of nota.items || []) {
    const r = porRubro.get(item.rubro_id) || { rubro_id: item.rubro_id, nombre: item.rubro?.nombre || "Sin rubro", items: [], proveedores: [] };
    r.items.push(item);
    porRubro.set(item.rubro_id, r);
  }
  if (!porRubro.size) return [];
  const relaciones = await ProveedorRubro.findAll({
    where: { rubro_id: { [Op.in]: [...porRubro.keys()] } },
    include: [{ model: Proveedor, as: "proveedor", where: { activo: true } }],
  });
  for (const pr of relaciones) porRubro.get(pr.rubro_id)?.proveedores.push(pr.proveedor);
  return [...porRubro.values()];
}

/**
 * Deja una cotización "pendiente" para cada proveedor con teléfono al que se le
 * pide (una por proveedor y nota: si ya tiene, no se toca). Así su respuesta
 * por WhatsApp encuentra dónde cargarse.
 */
export async function prepararCotizaciones(nota, rubros, { transaction } = {}) {
  const ids = [...new Set(rubros.flatMap((r) => r.proveedores.filter((p) => p.telefono).map((p) => p.id)))];
  if (!ids.length) return;
  const ya = new Set((await Cotizacion.findAll({
    where: { nota_pedido_id: nota.id, proveedor_id: { [Op.in]: ids } }, attributes: ["proveedor_id"], transaction,
  })).map((c) => c.proveedor_id));
  for (const proveedor_id of ids.filter((id) => !ya.has(id))) {
    await Cotizacion.create({ nota_pedido_id: nota.id, proveedor_id, fecha: hoyArgentina(), estado: "pendiente" }, { transaction });
  }
}

function motivoLegible(m) {
  const t = typeof m === "string" ? m : JSON.stringify(m || "");
  if (/no configurado/i.test(t)) return "el WhatsApp no está configurado en el servidor";
  return t.slice(0, 120) || "no se pudo mandar";
}

/**
 * Manda el pedido (saludo + PDF por rubro). Nunca tira error: devuelve a quién
 * salió y a quién no. Con `soloProveedores` (un Set de ids) se manda solo a esos.
 */
export async function mandarPedidos(nota, rubros, { soloProveedores = null } = {}) {
  const enviados = new Set();
  const fallidos = new Map();
  const sinTelefono = new Set();
  const rubrosSinProveedores = [];
  for (const r of rubros) {
    const destinatarios = r.proveedores.filter((p) => !soloProveedores || soloProveedores.has(p.id));
    if (!r.proveedores.length) { rubrosSinProveedores.push(r.nombre); continue; }
    if (!destinatarios.length) continue;
    let base64 = null;
    try {
      base64 = (await generarPdfSolicitud(nota, r.nombre, r.items)).toString("base64");
    } catch (err) {
      console.error(`⛔ No se pudo armar el PDF del rubro ${r.nombre}:`, err.message);
      for (const p of destinatarios) if (p.telefono) fallidos.set(p.nombre, "no se pudo armar el PDF del pedido");
      continue;
    }
    const archivo = `Solicitud_Cotizacion_N${nota.numero}_${r.nombre}.pdf`.replace(/[^\w.\-]+/g, "_");
    for (const p of destinatarios) {
      if (!p.telefono) { sinTelefono.add(p.nombre); continue; }
      const saludo = await sendWhatsApp(p.telefono, mensajeDeSaludo());
      const doc = saludo.ok ? await sendWhatsAppDocument(p.telefono, base64, archivo, "") : saludo;
      if (saludo.ok && doc.ok) enviados.add(p.nombre);
      else fallidos.set(p.nombre, motivoLegible(doc.message));
    }
  }
  return {
    enviados: [...enviados].filter((n) => !fallidos.has(n)),
    fallidos: [...fallidos].map(([proveedor, motivo]) => ({ proveedor, motivo })),
    sin_telefono: [...sinTelefono],
    rubros_sin_proveedores: rubrosSinProveedores,
  };
}

/** El resumen del envío en una o dos frases, para la pantalla. */
export function textoDelPedido(p) {
  const partes = [];
  if (p.enviados.length) partes.push(`Pedido de cotización enviado a ${p.enviados.length} proveedor(es): ${p.enviados.join(", ")}.`);
  if (p.fallidos.length) {
    partes.push(`No salió a ${p.fallidos.map((f) => `${f.proveedor} (${f.motivo})`).join("; ")}: se puede reenviar desde la nota.`);
  }
  if (p.sin_telefono.length) partes.push(`Sin teléfono, no se les mandó: ${p.sin_telefono.join(", ")}.`);
  if (p.rubros_sin_proveedores.length) partes.push(`Rubros sin proveedores cargados: ${p.rubros_sin_proveedores.join(", ")}.`);
  if (!partes.length) partes.push("No había a quién mandarle el pedido.");
  return partes.join(" ");
}
