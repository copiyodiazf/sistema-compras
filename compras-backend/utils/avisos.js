// Los avisos internos a Compras (WhatsApp y correo): "llegó una nota",
// "contestó un proveedor". Antes iban a Control de Gestión; desde el circuito
// nuevo (02/12/2026) la nota va directo a Compras.
//
//   WHATSAPP_COMPRAS  el teléfono de Compras
//   EMAIL_COMPRAS     el correo de Compras
//
// Son avisos: si no salen no se corta nada. Por WhatsApp salen por UltraMsg si
// está configurado; si no, por Meta como texto libre, que Meta entrega solo si
// ese teléfono le escribió al número de la empresa en las últimas 24 horas.
import { sendMail } from "./mailer.js";
import { ultraMsgConfigurado, sendWhatsApp } from "./ultramsg.js";
import { metaConfigurado, enviarTexto } from "./whatsappMeta.js";

export async function avisarACompras(texto, { asunto = null, html = null } = {}) {
  try {
    const tel = process.env.WHATSAPP_COMPRAS;
    if (tel) {
      if (ultraMsgConfigurado()) await sendWhatsApp(tel, texto);
      else if (metaConfigurado()) await enviarTexto(tel, texto);
    }
    const correo = process.env.EMAIL_COMPRAS;
    if (correo && asunto) await sendMail(correo, asunto, html || `<p>${texto}</p>`);
  } catch (err) {
    console.error("⚠️  No salió el aviso a Compras:", err.message);
  }
}
