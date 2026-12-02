// WhatsApp por UltraMsg: lo que se usaba hasta el 02/12/2026. Queda como
// alternativa si está configurado (ULTRAMSG_INSTANCE y ULTRAMSG_TOKEN), y para
// los avisos internos a Compras; lo principal es la API de Meta
// (utils/whatsappMeta.js). Antes vivía en routes/whatsapp.js.
import axios from "axios";

export function ultraMsgConfigurado() {
  return !!(process.env.ULTRAMSG_INSTANCE && process.env.ULTRAMSG_TOKEN);
}

/**
 * Manda un mensaje de texto.
 * @param {string} phone   número internacional, ej. "5491112345678"
 * @param {string} message el texto (admite el formato de WhatsApp)
 * @returns {Promise<{ ok: boolean, message?: string }>}
 */
export async function sendWhatsApp(phone, message) {
  const instance = process.env.ULTRAMSG_INSTANCE;
  const token = process.env.ULTRAMSG_TOKEN;
  if (!instance || !token) return { ok: false, message: "UltraMsg no configurado" };
  if (!phone) return { ok: false, message: "Número de teléfono no especificado" };
  try {
    const params = new URLSearchParams({ token, to: phone, body: message });
    await axios.post(`https://api.ultramsg.com/${instance}/messages/chat`, params.toString(), {
      headers: { "Content-Type": "application/x-www-form-urlencoded" }, timeout: 30000,
    });
    return { ok: true, sent: true };
  } catch (err) {
    console.error(`⛔ Error enviando WhatsApp (UltraMsg) a ${phone}:`, err.response?.data || err.message);
    return { ok: false, message: err.response?.data?.error || err.message };
  }
}

/** Manda un documento (PDF) en base64, con un texto. */
export async function sendWhatsAppDocument(phone, base64, filename, caption = "") {
  const instance = process.env.ULTRAMSG_INSTANCE;
  const token = process.env.ULTRAMSG_TOKEN;
  if (!instance || !token) return { ok: false, message: "UltraMsg no configurado" };
  if (!phone) return { ok: false, message: "Número no especificado" };
  try {
    const params = new URLSearchParams({ token, to: phone, filename, document: base64, caption });
    await axios.post(`https://api.ultramsg.com/${instance}/messages/document`, params.toString(), {
      headers: { "Content-Type": "application/x-www-form-urlencoded" }, timeout: 60000,
    });
    return { ok: true, sent: true };
  } catch (err) {
    console.error(`⛔ Error enviando documento (UltraMsg) a ${phone}:`, err.response?.data || err.message);
    return { ok: false, message: err.response?.data?.error || err.message };
  }
}
