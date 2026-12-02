// El pedido de cotización de cada subnota a cada proveedor (circuito nuevo,
// 02/12/2026), y el pedido de mejora de precio.
//
// Cuando Compras autoriza la nota sale un mensaje por subnota y proveedor, con
// el PDF de esa subnota (utils/pdfSolicitud.js). Por dónde sale:
//   1. WhatsApp de Meta (utils/whatsappMeta.js), si está configurado: una
//      plantilla aprobada con el PDF en el encabezado;
//   2. UltraMsg, si está configurado (lo de antes, queda como alternativa);
//   3. si no hay nada, queda "para mandar a mano": la pantalla ofrece el link
//      de WhatsApp con el texto ya escrito y el botón para bajar el PDF, y
//      Compras avisa cuando lo mandó.
// Un envío que falla no corta los demás: cada cotización guarda cómo le fue
// (envio_estado, envio_motivo, envio_fecha, envio_mensaje_id) y la respuesta
// dice a quién salió, a quién no y por qué.
import Cotizacion from "../models/Cotizacion.js";
import NotaPedido from "../models/NotaPedido.js";
import NotaPedidoItem from "../models/NotaPedidoItem.js";
import Subnota from "../models/Subnota.js";
import Proveedor from "../models/Proveedor.js";
import Obra from "../models/Obra.js";
import { generarPdfSolicitud } from "./pdfSolicitud.js";
import * as meta from "./whatsappMeta.js";
import { ultraMsgConfigurado, sendWhatsApp, sendWhatsAppDocument } from "./ultramsg.js";
import { empresa } from "../config/empresa.js";

// La hora de Argentina: en Render el servidor está en UTC, y a las 17 de acá
// el saludo decía "Buenas noches".
function saludoSegunHora() {
  const h = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: "America/Argentina/Buenos_Aires" }).format(new Date()));
  if (h < 12) return "Buenos días";
  if (h < 20) return "Buenas tardes";
  return "Buenas noches";
}

// "6.000" (como lo devuelve la base) → "6"; "2.500" → "2,5".
const fmtCantidad = (c) => Number(c).toLocaleString("es-AR", { maximumFractionDigits: 3 });

/** El texto del pedido para mandarlo a mano (con la lista, porque el PDF se adjunta aparte). */
export function textoDelPedido({ nota, subnota, items, proveedor }) {
  const lineas = [...(items || [])].sort((a, b) => a.id - b.id)
    .map((i) => `• ${i.descripcion}: ${fmtCantidad(i.cantidad)} ${i.unidad}${i.observaciones ? ` (${i.observaciones})` : ""}`);
  return (
    `${saludoSegunHora()}${proveedor?.nombre ? `, ${proveedor.nombre}` : ""}. Te escribimos de ${empresa.nombre}.\n` +
    `Te pedimos cotización del pedido *${subnota.codigo}* (${subnota.nombre})${nota?.obra?.nombre ? ` para la obra ${nota.obra.nombre}` : ""}:\n` +
    `${lineas.join("\n")}\n\n` +
    `Por favor indicá el precio de cada material, la forma de pago, el plazo de entrega y si incluye flete e IVA. ` +
    `Al contestar, mencioná el código ${subnota.codigo}. ¡Gracias!`
  );
}

export const nombreDelPdf = (subnota) => `Pedido_${subnota.codigo}.pdf`.replace(/[^\w.\-]+/g, "_");

/** La cotización con todo lo que hace falta para mandarle el pedido. */
export function cargarCotizacion(id, { transaction } = {}) {
  return Cotizacion.findByPk(id, {
    include: [
      { model: Proveedor, as: "proveedor" },
      { model: Subnota, as: "subnota", include: [{ model: NotaPedidoItem, as: "items" }] },
      { model: NotaPedido, as: "notaPedido", include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }] },
    ],
    transaction,
  });
}

/** El PDF del pedido de una cotización (para mandarlo o bajarlo). */
export function pdfDelPedido(cot) {
  return generarPdfSolicitud(cot.notaPedido, cot.subnota, [...(cot.subnota?.items || [])].sort((a, b) => a.id - b.id));
}

/** El último pedido de mejora que se le hizo (está en el historial). */
export const ultimaMejora = (cot) => (cot.historial || []).slice(-1)[0]?.mejora_pedida || null;

/** El texto y el link de WhatsApp para mandar a mano el último mensaje (pedido o mejora). */
export function linkAMano(cot, { nota, subnota, items }) {
  const proveedor = cot.proveedor;
  const texto = cot.envio_tipo === "mejora"
    ? ultimaMejora(cot)?.texto || ""
    : textoDelPedido({ nota, subnota, items, proveedor });
  return {
    tipo: cot.envio_tipo || "pedido",
    telefono: meta.normalizarTelefono(proveedor?.telefono),
    texto,
    link: meta.linkWaMe(proveedor?.telefono, texto),
  };
}

const ahora = () => new Date();

/**
 * Manda un mensaje (pedido o mejora) por donde se pueda y deja anotado cómo le
 * fue. Nunca tira error.
 * @returns {{ cotizacion_id, codigo, proveedor, resultado: "enviado"|"a_mano"|"fallo", motivo?, link?, texto? }}
 */
async function mandar(cot, tipo, { porMeta, porUltraMsg }) {
  const { proveedor, subnota, notaPedido: nota } = cot;
  const base = { cotizacion_id: cot.id, codigo: subnota?.codigo, subnota: subnota?.nombre, proveedor: proveedor?.nombre || "" };
  const anotar = (datos) => cot.update({ envio_tipo: tipo, envio_fecha: ahora(), envio_mensaje_id: null, envio_motivo: null, ...datos });
  const paraMano = () => linkAMano(cot, { nota, subnota, items: subnota?.items || [] });
  const fallo = async (motivo) => {
    await anotar({ envio_estado: "fallo", envio_motivo: motivo, envio_via: null });
    return { ...base, resultado: "fallo", motivo, ...paraMano() };
  };

  if (!String(proveedor?.telefono || "").trim()) return fallo("El proveedor no tiene teléfono cargado.");
  const tel = meta.normalizarTelefono(proveedor.telefono);
  if (!tel) return fallo(`El teléfono cargado (${proveedor.telefono}) no parece un número de WhatsApp.`);

  const plantilla = tipo === "mejora" ? "recotizacion" : "pedido";
  const faltan = meta.faltaParaPlantilla(plantilla);
  try {
    if (!faltan.length) {
      const r = await porMeta(tel);
      if (!r.ok) return fallo(r.motivo);
      await anotar({ envio_estado: "enviado", envio_via: "meta", envio_mensaje_id: r.id });
      return { ...base, resultado: "enviado", via: "meta" };
    }
    if (ultraMsgConfigurado()) {
      const r = await porUltraMsg(tel);
      if (!r.ok) return fallo(`UltraMsg: ${String(r.message || "no se pudo mandar").slice(0, 160)}`);
      await anotar({ envio_estado: "enviado", envio_via: "ultramsg" });
      return { ...base, resultado: "enviado", via: "ultramsg" };
    }
  } catch (err) {
    console.error(`⛔ Envío a ${proveedor?.nombre}:`, err.message);
    return fallo(meta.motivoMeta(err));
  }
  const motivo = meta.metaConfigurado()
    ? `Falta configurar ${faltan.join(", ")} en el servidor: mandalo a mano.`
    : "El WhatsApp del servidor no está configurado: mandalo a mano con el link.";
  await anotar({ envio_estado: "para_mandar_a_mano", envio_motivo: motivo, envio_via: null });
  return { ...base, resultado: "a_mano", motivo, ...paraMano() };
}

/** Manda el pedido de cotización de una cotización (cargada con cargarCotizacion). */
export function mandarPedido(cot) {
  const { proveedor, subnota, notaPedido: nota } = cot;
  const nombre = nombreDelPdf(subnota);
  return mandar(cot, "pedido", {
    porMeta: async (tel) => {
      const pdf = await pdfDelPedido(cot);
      const id = await meta.subirMedia(pdf, "application/pdf", nombre);
      return meta.enviarPlantilla(tel, meta.configMeta().plantillaPedido, {
        datos: [proveedor.nombre, empresa.nombre, subnota.codigo, nota?.obra?.nombre || "-"],
        documento: { id, nombre },
      });
    },
    porUltraMsg: async (tel) => {
      const pdf = await pdfDelPedido(cot);
      const texto = await sendWhatsApp(tel, textoDelPedido({ nota, subnota, items: subnota.items, proveedor }));
      if (!texto.ok) return texto;
      return sendWhatsAppDocument(tel, pdf.toString("base64"), nombre, "");
    },
  });
}

/** Manda el pedido de mejora de precio (el texto ya quedó en el historial). */
export function mandarMejora(cot, texto) {
  const { proveedor, subnota } = cot;
  return mandar(cot, "mejora", {
    porMeta: (tel) => meta.enviarPlantilla(tel, meta.configMeta().plantillaRecotizacion, {
      datos: [proveedor.nombre, empresa.nombre, subnota.codigo, texto],
    }),
    porUltraMsg: (tel) => sendWhatsApp(tel, texto),
  });
}

/** Manda varios, uno por uno: el que falla no corta a los demás. */
export async function mandarPedidos(cots) {
  const resultados = [];
  for (const c of cots) resultados.push(await mandarPedido(c));
  return agrupar(resultados);
}

export function agrupar(resultados) {
  return {
    enviados: resultados.filter((r) => r.resultado === "enviado"),
    a_mano: resultados.filter((r) => r.resultado === "a_mano"),
    fallidos: resultados.filter((r) => r.resultado === "fallo"),
  };
}

/** El resumen del envío en una o dos frases, para la pantalla. */
export function textoDeEnvios(p) {
  const nombres = (l) => l.map((r) => `${r.proveedor} (${r.codigo})`).join(", ");
  const partes = [];
  if (p.enviados.length) partes.push(`Salió por WhatsApp a ${p.enviados.length}: ${nombres(p.enviados)}.`);
  if (p.a_mano.length) partes.push(`${p.a_mano[0].motivo.replace(/[.:]?\s*mandalo a mano.*$/i, "")}. Para mandar a mano (${p.a_mano.length}): ${nombres(p.a_mano)}.`);
  if (p.fallidos.length) partes.push(`No salió a ${p.fallidos.map((r) => `${r.proveedor} (${r.codigo}: ${String(r.motivo).replace(/\.$/, "")})`).join("; ")}. Se puede reenviar o mandar a mano.`);
  if (!partes.length) partes.push("No había a quién mandarle el pedido.");
  return partes.join(" ");
}

/** El texto sugerido para pedir que mejore el precio, sin nombrar al otro proveedor. */
export function textoMejoraSugerido({ proveedor, subnota, mejorTotal }) {
  const plata = (n) => `$${Number(n).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return (
    `Hola ${proveedor?.nombre || ""}, por el pedido ${subnota.codigo} (${subnota.nombre}) ` +
    (mejorTotal ? `tenemos una oferta de ${plata(mejorTotal)} en total (con IVA). ` : "tenemos otras ofertas. ") +
    `¿Podés mejorar tu precio? Gracias.`
  ).replace(/\s+/g, " ").trim();
}
