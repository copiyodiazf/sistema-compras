import express from "express";
import axios from "axios";
import { Op } from "sequelize";
import Proveedor from "../models/Proveedor.js";
import Cotizacion from "../models/Cotizacion.js";
import CotizacionItem from "../models/CotizacionItem.js";
import NotaPedido from "../models/NotaPedido.js";
import NotaPedidoItem from "../models/NotaPedidoItem.js";
import Rubro from "../models/Rubro.js";
import { parsearMultiplesArchivos } from "../utils/parsearPresupuesto.js";
import { empresa } from "../config/empresa.js";
import { mismaClave } from "../utils/claves.js";

const router = express.Router();

// El proveedor activo con ese teléfono, comparando los últimos 10 dígitos.
const diezDigitos = (t) => String(t || "").replace(/\D/g, "").slice(-10);
async function proveedorPorTelefono(telefono) {
  const clave = diezDigitos(telefono);
  if (clave.length < 8) return null;
  const candidatos = await Proveedor.findAll({ where: { activo: true, telefono: { [Op.like]: `%${clave.slice(-4)}%` } } });
  return candidatos.find((p) => diezDigitos(p.telefono) === clave) || null;
}

// ─────────────────────────────────────────────────────────────────────────────
// BUFFER de archivos por proveedor (para juntar varias imágenes/PDFs de un
// mismo presupuesto que llegan en mensajes separados).
// Espera DEBOUNCE_MS desde el último archivo antes de procesar todo junto.
// ─────────────────────────────────────────────────────────────────────────────
const bufferMedia = new Map(); // phone -> { archivos:[{url,type}], texto, cotizacionId, timer }
const DEBOUNCE_MS = 60000; // 60 segundos de espera por más archivos

// Descarga un archivo desde una URL y devuelve { buffer, contentType }
// La URL la manda quien llama al webhook: solo https, sin redirecciones y con
// tope de tamaño. Antes se bajaba cualquier cosa entera a memoria (un archivo de
// 1 GB tiraba el servidor) y se seguían redirecciones a direcciones internas.
const MAX_MEDIA = 15 * 1024 * 1024;
async function descargarBuffer(url) {
  try {
    if (!/^https:\/\//i.test(String(url || ""))) {
      console.warn("⛔ Media de WhatsApp sin https, no se baja:", String(url).slice(0, 80));
      return null;
    }
    const res = await axios.get(url, {
      responseType: "arraybuffer",
      timeout: 30000,
      maxRedirects: 0,
      maxContentLength: MAX_MEDIA,
      maxBodyLength: MAX_MEDIA,
      headers: { "User-Agent": `${empresa.corto}-ComprasSystem/1.0` },
    });
    return { buffer: Buffer.from(res.data), contentType: res.headers["content-type"] || "" };
  } catch (err) {
    console.error("⛔ Error descargando media:", err.message);
    return null;
  }
}

async function procesarBufferMedia(phone) {
  const entry = bufferMedia.get(phone);
  if (!entry) return;
  bufferMedia.delete(phone);

  try {
    // Recargar la cotización con sus ítems (puede haber cambiado en la espera)
    const cotizacion = await Cotizacion.findByPk(entry.cotizacionId, {
      include: [
        {
          model: NotaPedido,
          as: "notaPedido",
          include: [{ model: NotaPedidoItem, as: "items", include: [{ model: Rubro, as: "rubro" }] }],
        },
        { model: Proveedor, as: "proveedor" },
      ],
    });
    if (!cotizacion) return;

    const items = cotizacion.notaPedido?.items || [];
    if (items.length === 0) return;
    const proveedor = cotizacion.proveedor;

    console.log(`🧮 Procesando ${entry.archivos.length} archivo(s) juntos de ${proveedor?.nombre || phone}...`);

    // Descargar todos los buffers
    const archivosBuffers = [];
    for (const media of entry.archivos) {
      const descargado = await descargarBuffer(media.url);
      if (descargado) {
        archivosBuffers.push({
          buffer: descargado.buffer,
          mimetype: (media.type || descargado.contentType || "").split(";")[0].trim().toLowerCase(),
        });
      }
    }

    if (archivosBuffers.length === 0) {
      console.warn(`⚠️ No se pudo descargar ningún archivo de ${proveedor?.nombre}`);
      return;
    }

    // Parsear TODOS los archivos juntos con la lógica robusta (IVA, escala, multi-archivo)
    const resultado = await parsearMultiplesArchivos(archivosBuffers, items);

    if (resultado.error && (!resultado.items_mapeados || resultado.items_mapeados.length === 0)) {
      console.warn(`⚠️ No se pudo parsear presupuesto de ${proveedor?.nombre}: ${resultado.error}`);
      return;
    }

    // Guardar los precios extraídos (ya vienen SIN IVA y con escala corregida)
    let itemsGuardados = 0;
    for (const item of resultado.items_mapeados || []) {
      if (!item.nota_pedido_item_id || item.precio_unitario == null) continue;
      const [cotItem, creado] = await CotizacionItem.findOrCreate({
        where: { cotizacion_id: cotizacion.id, nota_pedido_item_id: item.nota_pedido_item_id },
        defaults: { precio_unitario: item.precio_unitario, total: item.total },
      });
      if (!creado) await cotItem.update({ precio_unitario: item.precio_unitario, total: item.total });
      itemsGuardados++;
    }

    // Armar observación: estado de IVA + lo que escribió el proveedor
    const notaIva = resultado.tiene_iva
      ? "IVA discriminado en la factura (precios cargados SIN IVA)"
      : "Precios venían con IVA incluido — divididos por 1,21 para cargar SIN IVA";
    let obsFinal = `[AUTO] ${notaIva}`;
    if (entry.texto) obsFinal += `\n${entry.texto}`;

    // Lo que ya decía la cotización queda (un segundo archivo no borra lo del
    // primero), y una que se adjudicó mientras tanto sigue adjudicada.
    const obsAntes = cotizacion.observaciones || "";
    await cotizacion.update({
      estado: cotizacion.estado === "adjudicada" ? "adjudicada" : "recibida",
      auto_leida: true,
      observaciones: obsAntes && !obsAntes.includes(obsFinal) ? `${obsAntes}\n${obsFinal}` : obsFinal,
    });

    console.log(`✅ Presupuesto de ${proveedor?.nombre} procesado: ${itemsGuardados} ítems de ${archivosBuffers.length} archivo(s) | IVA discriminado: ${resultado.tiene_iva}`);

    // Notificar a Compras
    const waCompras = process.env.WHATSAPP_COMPRAS;
    if (waCompras) {
      const nota = cotizacion.notaPedido;
      let msg =
        `💰 *COTIZACIÓN RECIBIDA Y PROCESADA*\n\n` +
        `🏢 Proveedor: *${proveedor?.nombre || "-"}*\n` +
        `📋 Nota de Pedido N° ${nota?.numero || "-"}\n` +
        `📎 Archivos recibidos: ${archivosBuffers.length}\n` +
        `📦 Ítems cargados: ${itemsGuardados}\n` +
        `🧾 ${resultado.tiene_iva ? "IVA discriminado" : "Precios con IVA → convertidos a sin IVA"}\n`;
      if (entry.texto) msg += `📝 Nota del proveedor: _"${entry.texto}"_\n`;
      msg += `\nLa cotización se cargó automáticamente al cuadro comparativo. Ya podés revisarla en el sistema.`;
      await sendWhatsApp(waCompras, msg);
    }
  } catch (err) {
    console.error("⛔ Error procesando buffer de media:", err.message);
  }
}

/**
 * Envía un mensaje de WhatsApp a un número específico vía UltraMsg.
 * @param {string} phone - Número en formato internacional, ej: "5491112345678"
 * @param {string} message - Cuerpo del mensaje (soporta markdown de WhatsApp)
 * @returns {Promise<{ok: boolean, message?: string}>}
 */
export async function sendWhatsApp(phone, message) {
  const instance = process.env.ULTRAMSG_INSTANCE;
  const token = process.env.ULTRAMSG_TOKEN;

  if (!instance || !token) {
    console.warn("⚠️  ULTRAMSG_INSTANCE o ULTRAMSG_TOKEN no configurados");
    return { ok: false, message: "UltraMsg no configurado" };
  }

  if (!phone) {
    console.warn("⚠️  sendWhatsApp: número de teléfono no especificado");
    return { ok: false, message: "Número de teléfono no especificado" };
  }

  try {
    const url = `https://api.ultramsg.com/${instance}/messages/chat`;
    const params = new URLSearchParams({ token, to: phone, body: message });
    const res = await axios.post(url, params.toString(), {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
    console.log(`✅ WhatsApp enviado a ${phone}:`, res.data);
    return { ok: true, sent: true };
  } catch (err) {
    console.error(`⛔ Error enviando WhatsApp a ${phone}:`, err.response?.data || err.message);
    return { ok: false, message: err.response?.data || err.message };
  }
}

/**
 * Envía un documento (PDF, etc.) por WhatsApp vía UltraMsg, usando base64.
 * @param {string} phone   número internacional
 * @param {string} base64  contenido del archivo en base64 (sin prefijo data:)
 * @param {string} filename nombre del archivo (ej: "Solicitud.pdf")
 * @param {string} caption  texto que acompaña al documento
 */
export async function sendWhatsAppDocument(phone, base64, filename, caption = "") {
  const instance = process.env.ULTRAMSG_INSTANCE;
  const token = process.env.ULTRAMSG_TOKEN;
  if (!instance || !token) {
    console.warn("⚠️  ULTRAMSG_INSTANCE o ULTRAMSG_TOKEN no configurados");
    return { ok: false, message: "UltraMsg no configurado" };
  }
  if (!phone) {
    console.warn("⚠️  sendWhatsAppDocument: número no especificado");
    return { ok: false, message: "Número no especificado" };
  }
  try {
    const url = `https://api.ultramsg.com/${instance}/messages/document`;
    const params = new URLSearchParams({ token, to: phone, filename, document: base64, caption });
    const res = await axios.post(url, params.toString(), {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
    console.log(`✅ WhatsApp DOC enviado a ${phone}:`, res.data);
    return { ok: true, sent: true };
  } catch (err) {
    console.error(`⛔ Error enviando DOC a ${phone}:`, err.response?.data || err.message);
    return { ok: false, message: err.response?.data || err.message };
  }
}

/**
 * POST /api/whatsapp/webhook
 * Recibe mensajes entrantes de UltraMsg.
 * Cuando un proveedor responde con su presupuesto (imagen/PDF/Excel/texto),
 * el sistema intenta leerlo automáticamente con Claude y completa el cuadro comparativo.
 *
 * Configuración en UltraMsg: Settings → Webhooks → URL = https://TU-URL/api/whatsapp/webhook
 */
router.post("/webhook", async (req, res) => {
  // Este endpoint es público —lo llama UltraMsg, no una persona— y ESCRIBE en
  // la base: da de alta cotizaciones de proveedores. Sin verificar quién lo
  // llama, cualquiera que conozca la URL puede inventar una cotización.
  //
  // El token se configura en UltraMsg junto con la URL del webhook. Sin la
  // variable el webhook queda cerrado: antes seguía abierto, y cualquiera con el
  // teléfono de un proveedor podía cargarle precios a una cotización o hacer
  // que el servidor bajara cualquier URL (auditoría del 19/11/2026).
  const esperado = process.env.ULTRAMSG_WEBHOOK_TOKEN;
  if (!esperado) {
    console.warn("⚠️  Webhook de WhatsApp rechazado: falta ULTRAMSG_WEBHOOK_TOKEN en el servidor");
    return res.status(503).json({ error: "El webhook no está configurado en este servidor." });
  }
  const recibido = req.get("X-Webhook-Token") || req.query?.token || req.body?.token || "";
  if (!mismaClave(recibido, esperado)) {
    console.warn(`⚠️  Webhook de WhatsApp con token inválido desde ${req.ip}`);
    return res.status(401).json({ error: "Token inválido" });
  }

  // Siempre responder 200 para que UltraMsg no reintente
  res.status(200).json({ ok: true });

  try {
    const data = req.body?.data || req.body;
    if (!data) return;

    // Ignorar mensajes propios (enviados por el sistema)
    if (data.fromMe || data.from_me) return;

    // Extraer campos del payload de UltraMsg
    const fromRaw = data.from || "";
    const phone = fromRaw.replace(/@c\.us$/, "").replace(/@s\.whatsapp\.net$/, "");
    const tipo = (data.type || "").toLowerCase();
    const mediaUrl = data.media || data.mediaUrl || null;
    const mimeType = data.mimetype || data.mimeType || "";
    const textoMensaje = tipo === "chat" ? (data.body || "") : (data.body || data.caption || "");

    if (!phone) return;

    console.log(`📥 Webhook WA recibido de ${phone} — tipo: ${tipo}`);

    // Clasificar el mensaje entrante
    // Un presupuesto es una foto, un PDF o una planilla: un video se mandaba a
    // la IA como si fuera texto.
    const tieneMedia = ["image", "document"].includes(tipo) && mediaUrl;
    const textoLimpio = (textoMensaje || "").trim();

    if (!tieneMedia && !textoLimpio) {
      console.log(`⏭ Ignorado: sin media ni texto de ${phone}`);
      return;
    }

    // Buscar proveedor por teléfono. Por los últimos 10 dígitos (característica
    // y número): WhatsApp manda 5493854123456 y el proveedor puede estar
    // cargado como 3854123456 o "+54 9 385 412-3456".
    const proveedor = await proveedorPorTelefono(phone);
    if (!proveedor) {
      console.log(`⏭ Ignorado: no hay proveedor activo con teléfono ${phone}`);
      return;
    }

    // ─────────────────────────────────────────────────────────────────────
    // CASO A: mensaje de TEXTO sin archivo → guardar como OBSERVACIÓN
    // (ej: "con descuento te queda en $700.000", "cheque 30 60 90")
    // ─────────────────────────────────────────────────────────────────────
    if (!tieneMedia) {
      // Detectar si el texto es información comercial relevante
      const tieneDigito = /\d/.test(textoLimpio);
      const palabrasClave = /(descuento|cheque|contado|efectivo|transferenc|d[ií]as|plazo|pago|entrega|adelanto|anticipo|cuota|financ|bonific|%|\$|iva|final)/i;
      const esRelevante = textoLimpio.length > 8 && (tieneDigito || palabrasClave.test(textoLimpio));

      if (!esRelevante) {
        console.log(`⏭ Texto ignorado (no parece info comercial): "${textoLimpio}"`);
        return;
      }

      // Buscar la cotización más reciente del proveedor (pendiente o recibida)
      const cotObs = await Cotizacion.findOne({
        where: { proveedor_id: proveedor.id, estado: { [Op.in]: ["pendiente", "recibida"] } },
        include: [{ model: NotaPedido, as: "notaPedido", where: { estado: "aprobada" } }],
        order: [["createdAt", "DESC"]],
      });

      if (!cotObs) {
        console.log(`⏭ Texto de ${proveedor.nombre} sin cotización asociada para guardar observación`);
        return;
      }

      const obsActual = cotObs.observaciones || "";
      const nuevaObs = obsActual ? `${obsActual}\n• ${textoLimpio}` : `• ${textoLimpio}`;
      await cotObs.update({ observaciones: nuevaObs });
      console.log(`📝 Observación guardada en cotización de ${proveedor.nombre}: "${textoLimpio}"`);

      // Avisar a compras que el proveedor agregó una observación
      const waCompras = process.env.WHATSAPP_COMPRAS;
      if (waCompras) {
        await sendWhatsApp(
          waCompras,
          `📝 *${proveedor.nombre}* agregó una observación a su cotización:\n\n_"${textoLimpio}"_`
        );
      }
      return;
    }

    // ─────────────────────────────────────────────────────────────────────
    // CASO B: mensaje con ARCHIVO → parsear presupuesto
    // ─────────────────────────────────────────────────────────────────────
    // La cotización a la que va: la más reciente que espera respuesta (la deja
    // el pedido al aprobar la nota, utils/pedidoCotizacion.js). Si ya contestó,
    // la más reciente con precios: un archivo que llega después del primero (o
    // una corrección) completa esa misma. Una ya adjudicada no se toca.
    const buscarCotizacion = (estado) => Cotizacion.findOne({
      where: { proveedor_id: proveedor.id, estado },
      include: [
        {
          model: NotaPedido,
          as: "notaPedido",
          where: { estado: "aprobada" },
          include: [
            {
              model: NotaPedidoItem,
              as: "items",
              include: [{ model: Rubro, as: "rubro" }],
            },
          ],
        },
      ],
      order: [["createdAt", "DESC"]],
    });
    const cotizacion = (await buscarCotizacion("pendiente")) || (await buscarCotizacion("recibida"));

    if (!cotizacion) {
      console.log(`⏭ Ignorado: ${proveedor.nombre} no tiene cotizaciones abiertas en notas aprobadas`);
      return;
    }

    const items = cotizacion.notaPedido?.items || [];
    if (items.length === 0) {
      console.log(`⏭ Ignorado: la nota no tiene ítems`);
      return;
    }

    // Acumular el archivo en el buffer del proveedor (espera por más archivos)
    let entry = bufferMedia.get(phone);
    if (!entry) {
      entry = { archivos: [], texto: "", cotizacionId: cotizacion.id, timer: null };
      bufferMedia.set(phone, entry);
    }
    entry.cotizacionId = cotizacion.id;
    entry.archivos.push({ url: mediaUrl, type: mimeType });
    if (textoLimpio) entry.texto += (entry.texto ? "\n" : "") + textoLimpio;

    // Reiniciar el temporizador: procesar 35s después del último archivo
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => procesarBufferMedia(phone), DEBOUNCE_MS);

    console.log(`📎 Archivo ${entry.archivos.length} acumulado de ${proveedor.nombre}. Esperando más archivos (${DEBOUNCE_MS/1000}s)...`);

  } catch (err) {
    console.error("⛔ Error en webhook de WhatsApp:", err.message);
  }
});

export default router;