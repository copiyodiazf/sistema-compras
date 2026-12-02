// Lo que contestan los proveedores por WhatsApp (circuito nuevo, 02/12/2026).
//
//   GET  /api/whatsapp/meta     Meta verifica el webhook (hub.mode, hub.verify_token, hub.challenge)
//   POST /api/whatsapp/meta     Meta avisa los mensajes que llegan y cómo salieron los que se mandaron
//   POST /api/whatsapp/webhook  lo mismo, de UltraMsg (lo de antes, si sigue configurado)
//
// Cada mensaje de un proveedor (texto, documento o imagen) se junta con los que
// mande en el próximo minuto —un presupuesto suele llegar en varias fotos y un
// "pago contado" aparte— y después se lee todo junto con la IA y se reparte a
// sus cotizaciones (utils/respuestas.js).
import express from "express";
import axios from "axios";
import Cotizacion from "../models/Cotizacion.js";
import { empresa } from "../config/empresa.js";
import { mismaClave } from "../utils/claves.js";
import { configMeta, firmaValida, bajarMedia, motivoMeta } from "../utils/whatsappMeta.js";
import { proveedorPorTelefono, procesarRespuesta } from "../utils/respuestas.js";

const router = express.Router();

// ── Juntar lo que manda cada proveedor ───────────────────────────────────
// WHATSAPP_ESPERA_MS: cuánto se espera después del último mensaje (60 s; en las pruebas, menos).
const espera = () => Number(process.env.WHATSAPP_ESPERA_MS ?? 60000);
const bufferes = new Map(); // proveedor_id → { proveedor, archivos, textos, timer }

function juntar(proveedor, { archivo = null, texto = "" }) {
  const e = bufferes.get(proveedor.id) || { proveedor, archivos: [], textos: [], timer: null };
  if (archivo) e.archivos.push(archivo);
  if (String(texto || "").trim()) e.textos.push(String(texto).trim());
  clearTimeout(e.timer);
  e.timer = setTimeout(() => procesar(proveedor.id), espera());
  bufferes.set(proveedor.id, e);
}

async function procesar(proveedorId) {
  const e = bufferes.get(proveedorId);
  bufferes.delete(proveedorId);
  if (!e) return;
  try {
    const r = await procesarRespuesta({ proveedor: e.proveedor, archivos: e.archivos, texto: e.textos.join("\n") });
    console.log(`📥 ${e.proveedor.nombre}: ${e.archivos.length} archivo(s), ${e.textos.length} texto(s) → ${r.resultado}${r.modelo ? ` (${r.modelo})` : ""}`);
  } catch (err) {
    console.error(`⛔ Procesando lo que mandó ${e.proveedor.nombre}:`, err.message);
  }
}

// Meta puede mandar el mismo aviso dos veces: los últimos ids ya vistos.
const vistos = new Set();
function yaVisto(id) {
  if (!id) return false;
  if (vistos.has(id)) return true;
  vistos.add(id);
  if (vistos.size > 1000) vistos.delete(vistos.values().next().value);
  return false;
}

// ── Meta ─────────────────────────────────────────────────────────────────

// La verificación que hace Meta al configurar el webhook: devuelve el número
// que manda si la palabra coincide con WHATSAPP_VERIFY_TOKEN.
router.get("/meta", (req, res) => {
  const { verifyToken } = configMeta();
  const modo = req.query["hub.mode"];
  const palabra = req.query["hub.verify_token"];
  const desafio = req.query["hub.challenge"];
  if (modo === "subscribe" && verifyToken && mismaClave(palabra, verifyToken)) {
    return res.status(200).type("text/plain").send(String(desafio ?? ""));
  }
  return res.status(403).json({ error: "La palabra de verificación no coincide." });
});

router.post("/meta", async (req, res) => {
  // Este endpoint es público (lo llama Meta) y escribe en la base: con
  // WHATSAPP_APP_SECRET se verifica que cada aviso venga firmado por Meta. En
  // producción, sin el secreto, queda cerrado: si no, cualquiera que conozca la
  // dirección podría inventarle un presupuesto a un proveedor.
  const { appSecret } = configMeta();
  if (appSecret) {
    if (!firmaValida(req.rawBody, req.get("X-Hub-Signature-256"), appSecret)) {
      console.warn(`⚠️  Webhook de Meta con firma inválida desde ${req.ip}`);
      return res.status(401).json({ error: "Firma inválida" });
    }
  } else if (process.env.NODE_ENV === "production") {
    console.warn("⚠️  Webhook de Meta rechazado: falta WHATSAPP_APP_SECRET en el servidor");
    return res.status(503).json({ error: "El webhook no está configurado en este servidor." });
  }

  // Contestar enseguida: Meta reintenta si tarda.
  res.status(200).json({ ok: true });
  try {
    await avisoDeMeta(req.body);
  } catch (err) {
    console.error("⛔ Webhook de Meta:", err.message);
  }
});

async function avisoDeMeta(cuerpo) {
  for (const entrada of cuerpo?.entry || []) {
    for (const cambio of entrada?.changes || []) {
      const v = cambio?.value || {};
      // Cómo salió lo que mandamos: si Meta dice que falló, queda anotado.
      for (const st of v.statuses || []) {
        if (st?.status !== "failed" || !st.id) continue;
        const e = st.errors?.[0] || {};
        const motivo = motivoMeta({ response: { data: { error: { code: e.code, message: e.title || e.message, error_data: e.error_data } } } });
        const [n] = await Cotizacion.update({ envio_estado: "fallo", envio_motivo: motivo }, { where: { envio_mensaje_id: st.id } });
        if (n) console.warn(`⚠️  WhatsApp no entregó ${st.id}: ${motivo}`);
      }
      for (const m of v.messages || []) {
        if (yaVisto(m?.id)) continue;
        const proveedor = await proveedorPorTelefono(m.from);
        if (!proveedor) { console.log(`⏭ WhatsApp de ${m.from}: no es un proveedor activo`); continue; }
        if (m.type === "text") {
          juntar(proveedor, { texto: m.text?.body });
        } else if (m.type === "document" || m.type === "image") {
          const media = m[m.type] || {};
          try {
            // Se baja ya: la dirección que da Meta vence en unos minutos.
            const bajado = await bajarMedia(media.id);
            juntar(proveedor, { archivo: { buffer: bajado.buffer, mimetype: bajado.mimetype || media.mime_type || "" }, texto: media.caption });
          } catch (err) {
            console.error(`⛔ No se pudo bajar el archivo de ${proveedor.nombre}:`, err.message);
            juntar(proveedor, { texto: `${media.caption || ""} [mandó un archivo que no se pudo bajar: pedíselo de nuevo]`.trim() });
          }
        } else {
          console.log(`⏭ ${proveedor.nombre} mandó un ${m.type}: no se lee (solo texto, documentos e imágenes)`);
        }
      }
    }
  }
}

// ── UltraMsg (lo de antes) ───────────────────────────────────────────────

// La URL la manda quien llama al webhook: solo https, sin redirecciones y con
// tope de tamaño (auditoría del 19/11/2026).
const MAX_MEDIA = 15 * 1024 * 1024;
async function descargarBuffer(url) {
  if (!/^https:\/\//i.test(String(url || ""))) return null;
  try {
    const r = await axios.get(url, {
      responseType: "arraybuffer", timeout: 30000, maxRedirects: 0, maxContentLength: MAX_MEDIA, maxBodyLength: MAX_MEDIA,
      headers: { "User-Agent": `${empresa.corto}-ComprasSystem/1.0` },
    });
    return { buffer: Buffer.from(r.data), contentType: r.headers["content-type"] || "" };
  } catch (err) {
    console.error("⛔ Error descargando media de UltraMsg:", err.message);
    return null;
  }
}

/**
 * POST /api/whatsapp/webhook — los mensajes que llegan por UltraMsg.
 * Configuración en UltraMsg: Settings → Webhooks → URL = https://TU-URL/api/whatsapp/webhook?token=...
 */
router.post("/webhook", async (req, res) => {
  // Público y escribe en la base: sin el token, cerrado (auditoría del 19/11/2026).
  const esperado = process.env.ULTRAMSG_WEBHOOK_TOKEN;
  if (!esperado) return res.status(503).json({ error: "El webhook no está configurado en este servidor." });
  const recibido = req.get("X-Webhook-Token") || req.query?.token || req.body?.token || "";
  if (!mismaClave(recibido, esperado)) {
    console.warn(`⚠️  Webhook de UltraMsg con token inválido desde ${req.ip}`);
    return res.status(401).json({ error: "Token inválido" });
  }
  res.status(200).json({ ok: true });

  try {
    const data = req.body?.data || req.body;
    if (!data || data.fromMe || data.from_me) return;
    const phone = String(data.from || "").replace(/@c\.us$/, "").replace(/@s\.whatsapp\.net$/, "");
    if (!phone) return;
    const tipo = String(data.type || "").toLowerCase();
    const texto = tipo === "chat" ? data.body || "" : data.body || data.caption || "";
    const proveedor = await proveedorPorTelefono(phone);
    if (!proveedor) return;
    if (["image", "document"].includes(tipo) && (data.media || data.mediaUrl)) {
      const bajado = await descargarBuffer(data.media || data.mediaUrl);
      if (bajado) {
        juntar(proveedor, { archivo: { buffer: bajado.buffer, mimetype: String(data.mimetype || data.mimeType || bajado.contentType).split(";")[0].trim().toLowerCase() }, texto: tipo === "chat" ? "" : texto });
        return;
      }
    }
    if (String(texto).trim()) juntar(proveedor, { texto });
  } catch (err) {
    console.error("⛔ Error en webhook de UltraMsg:", err.message);
  }
});

export default router;
