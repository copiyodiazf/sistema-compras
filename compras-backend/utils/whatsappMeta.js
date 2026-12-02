// WhatsApp por la API oficial de Meta (WhatsApp Cloud API). Circuito nuevo,
// 02/12/2026: los pedidos de cotización salen por acá, y las respuestas de los
// proveedores llegan al webhook /api/whatsapp/meta (routes/whatsapp.js).
//
// ── Variables de entorno ─────────────────────────────────────────────────
//
//   WHATSAPP_TOKEN                   el token de acceso (de un usuario del sistema de Meta)
//   WHATSAPP_PHONE_NUMBER_ID         el id del número que manda (no es el teléfono)
//   WHATSAPP_API_VERSION             la versión de la Graph API (por defecto v23.0)
//   WHATSAPP_PLANTILLA_PEDIDO        el nombre de la plantilla del pedido de cotización
//   WHATSAPP_PLANTILLA_RECOTIZACION  el de la plantilla para pedir que mejoren el precio
//   WHATSAPP_PLANTILLA_IDIOMA        el idioma de las dos plantillas (por defecto es_AR)
//   WHATSAPP_VERIFY_TOKEN            la palabra que se carga en Meta al configurar el webhook
//   WHATSAPP_APP_SECRET              el secreto de la app: con él se verifica que cada
//                                    aviso del webhook venga de Meta
//   WHATSAPP_GRAPH_URL               solo para las pruebas (un Meta de mentira)
//
// A un proveedor que no escribió en las últimas 24 horas, Meta solo deja
// mandarle una plantilla aprobada: por eso el pedido y el pedido de mejora son
// plantillas, con el PDF de la subnota en el encabezado. Cómo se arman, en
// CLAUDE.md.
//
// Sin configurar (hoy producción no tiene nada) no falla: utils/pedidoCotizacion.js
// deja el envío "para mandar a mano" y la pantalla ofrece el link de WhatsApp.
import axios from "axios";
import crypto from "crypto";

const MAX_MEDIA = 15 * 1024 * 1024;

export function configMeta() {
  const e = process.env;
  return {
    token: e.WHATSAPP_TOKEN || "",
    phoneNumberId: e.WHATSAPP_PHONE_NUMBER_ID || "",
    version: e.WHATSAPP_API_VERSION || "v23.0",
    plantillaPedido: e.WHATSAPP_PLANTILLA_PEDIDO || "",
    plantillaRecotizacion: e.WHATSAPP_PLANTILLA_RECOTIZACION || "",
    idioma: e.WHATSAPP_PLANTILLA_IDIOMA || "es_AR",
    verifyToken: e.WHATSAPP_VERIFY_TOKEN || "",
    appSecret: e.WHATSAPP_APP_SECRET || "",
    graph: (e.WHATSAPP_GRAPH_URL || "https://graph.facebook.com").replace(/\/+$/, ""),
  };
}

/** ¿Puede mandar mensajes? (token y número; las plantillas se miran aparte) */
export function metaConfigurado() {
  const c = configMeta();
  return !!(c.token && c.phoneNumberId);
}

/** Lo que falta para mandar esa plantilla ("pedido" | "recotizacion"), o []. */
export function faltaParaPlantilla(tipo) {
  const c = configMeta();
  const faltan = [];
  if (!c.token) faltan.push("WHATSAPP_TOKEN");
  if (!c.phoneNumberId) faltan.push("WHATSAPP_PHONE_NUMBER_ID");
  if (tipo === "pedido" && !c.plantillaPedido) faltan.push("WHATSAPP_PLANTILLA_PEDIDO");
  if (tipo === "recotizacion" && !c.plantillaRecotizacion) faltan.push("WHATSAPP_PLANTILLA_RECOTIZACION");
  return faltan;
}

const url = (c, ruta) => `${c.graph}/${c.version}/${ruta}`;

// ── Teléfonos ────────────────────────────────────────────────────────────

/**
 * El teléfono como lo quiere WhatsApp: 549 + característica + número (10
 * dígitos), sin el 0 ni el 15. Los proveedores están cargados de cualquier
 * manera: "+54 9 385 412-3456", "0385 15 412-3456", "3854123456".
 * Un número de otro país (no empieza con 54 ni parece argentino) va tal cual.
 * @returns {string|null} null si no se puede armar un número válido
 */
export function normalizarTelefono(valor) {
  let d = String(valor || "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (!d) return null;
  let resto;
  if (d.startsWith("54")) {
    resto = d.slice(2);
    if (resto.startsWith("9")) resto = resto.slice(1);
  } else if (d.startsWith("0") || d.length === 10 || d.length === 12) {
    resto = d;
  } else {
    // Otro país: lo que haya, si tiene largo de teléfono.
    return d.length >= 8 && d.length <= 15 ? d : null;
  }
  resto = resto.replace(/^0+/, "");
  // El 15 de los celulares va después de la característica (2, 3 o 4 dígitos).
  if (resto.length === 12) {
    for (const largo of [2, 3, 4]) {
      if (resto.substr(largo, 2) === "15") { resto = resto.slice(0, largo) + resto.slice(largo + 2); break; }
    }
  }
  return resto.length === 10 ? `549${resto}` : null;
}

/** Los últimos 10 dígitos: así se reconoce al proveedor que escribe. */
export const diezDigitos = (t) => String(t || "").replace(/\D/g, "").slice(-10);

/** El link para abrir WhatsApp con el texto ya escrito (para mandarlo a mano). */
export function linkWaMe(telefono, texto) {
  const tel = normalizarTelefono(telefono);
  if (!tel) return null;
  return `https://wa.me/${tel}?text=${encodeURIComponent(texto || "")}`;
}

// ── Errores de Meta, en castellano ───────────────────────────────────────

const ERRORES = {
  190: "El token de WhatsApp venció o no es válido: hay que cargar uno nuevo en el servidor.",
  131026: "Ese número no tiene WhatsApp o no puede recibir el mensaje.",
  131047: "El proveedor no escribió en las últimas 24 horas: hace falta mandarlo con una plantilla aprobada.",
  131051: "WhatsApp no acepta ese tipo de mensaje.",
  131053: "WhatsApp no pudo usar el PDF del pedido.",
  132000: "La plantilla no tiene la misma cantidad de datos que manda el sistema: revisala en Meta.",
  132001: "La plantilla no existe o todavía no está aprobada en ese idioma.",
  132005: "El texto de la plantilla quedó demasiado largo.",
  132007: "La plantilla no cumple las reglas de Meta.",
  132012: "Los datos de la plantilla no tienen el formato que espera Meta.",
  133010: "El número de WhatsApp de la empresa no está registrado en Meta.",
  130429: "WhatsApp frenó los envíos por un rato (demasiados seguidos): probá de nuevo en unos minutos.",
  131056: "Demasiados mensajes seguidos a ese número: probá de nuevo en unos minutos.",
  368: "Meta bloqueó temporalmente la cuenta de WhatsApp de la empresa.",
};

export function motivoMeta(err) {
  const e = err?.response?.data?.error;
  if (e) {
    const conocido = ERRORES[e.code] || ERRORES[e.error_subcode];
    if (conocido) return conocido;
    const detalle = e.error_data?.details || e.message || "";
    return `WhatsApp contestó: ${String(detalle).slice(0, 200)}`;
  }
  if (err?.response?.status === 401) return ERRORES[190];
  if (err?.code === "ECONNABORTED" || /timeout/i.test(err?.message || "")) return "WhatsApp no contestó a tiempo.";
  if (err?.code === "ENOTFOUND" || err?.code === "ECONNREFUSED") return "No se pudo conectar con WhatsApp.";
  return `No se pudo mandar: ${String(err?.message || err).slice(0, 160)}`;
}

// Meta no acepta saltos de línea, tabulaciones ni más de 4 espacios seguidos
// dentro de un dato de plantilla.
const datoDePlantilla = (t) => String(t ?? "").replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim().slice(0, 1000) || "-";

// ── Mandar ───────────────────────────────────────────────────────────────

/** Sube un archivo a Meta y devuelve su id, para usarlo en un mensaje. */
export async function subirMedia(buffer, mimetype, nombre) {
  const c = configMeta();
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", mimetype);
  form.append("file", new Blob([buffer], { type: mimetype }), nombre);
  const r = await axios.post(url(c, `${c.phoneNumberId}/media`), form, {
    headers: { Authorization: `Bearer ${c.token}` }, timeout: 60000,
  });
  if (!r.data?.id) throw new Error("Meta no devolvió el id del archivo");
  return r.data.id;
}

/**
 * Manda una plantilla aprobada.
 * @param {string} telefono   ya normalizado (549...)
 * @param {string} plantilla  el nombre de la plantilla en Meta
 * @param {{ datos?: string[], documento?: { id: string, nombre: string } }} opciones
 * @returns {Promise<{ ok: true, id: string } | { ok: false, motivo: string }>}
 */
export async function enviarPlantilla(telefono, plantilla, { datos = [], documento = null } = {}) {
  const c = configMeta();
  const components = [];
  if (documento) {
    components.push({ type: "header", parameters: [{ type: "document", document: { id: documento.id, filename: documento.nombre } }] });
  }
  if (datos.length) {
    components.push({ type: "body", parameters: datos.map((t) => ({ type: "text", text: datoDePlantilla(t) })) });
  }
  try {
    const r = await axios.post(url(c, `${c.phoneNumberId}/messages`), {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: telefono,
      type: "template",
      template: { name: plantilla, language: { code: c.idioma }, ...(components.length ? { components } : {}) },
    }, { headers: { Authorization: `Bearer ${c.token}` }, timeout: 30000 });
    const id = r.data?.messages?.[0]?.id;
    if (!id) return { ok: false, motivo: "WhatsApp no confirmó el envío." };
    return { ok: true, id };
  } catch (err) {
    return { ok: false, motivo: motivoMeta(err) };
  }
}

/**
 * Un mensaje de texto libre. Meta solo lo entrega si esa persona escribió en
 * las últimas 24 horas: sirve para los avisos internos a Compras, no para los
 * pedidos.
 */
export async function enviarTexto(telefono, texto) {
  const c = configMeta();
  const tel = normalizarTelefono(telefono);
  if (!c.token || !c.phoneNumberId || !tel) return { ok: false, motivo: "WhatsApp no configurado" };
  try {
    const r = await axios.post(url(c, `${c.phoneNumberId}/messages`), {
      messaging_product: "whatsapp", recipient_type: "individual", to: tel, type: "text", text: { body: String(texto).slice(0, 4000) },
    }, { headers: { Authorization: `Bearer ${c.token}` }, timeout: 30000 });
    return { ok: true, id: r.data?.messages?.[0]?.id || null };
  } catch (err) {
    return { ok: false, motivo: motivoMeta(err) };
  }
}

// ── Recibir ──────────────────────────────────────────────────────────────

/**
 * Baja un archivo que mandó un proveedor: Meta da primero la dirección (que
 * vence en unos minutos) y después se baja con el mismo token.
 * @returns {Promise<{ buffer: Buffer, mimetype: string }>}
 */
export async function bajarMedia(mediaId) {
  const c = configMeta();
  const auth = { Authorization: `Bearer ${c.token}` };
  const info = await axios.get(url(c, encodeURIComponent(mediaId)), { headers: auth, timeout: 30000 });
  const direccion = String(info.data?.url || "");
  // Solo lo que dice Meta, y por https (salvo el Meta de mentira de las pruebas).
  const delSimulador = direccion.startsWith(`${c.graph}/`) && c.graph !== "https://graph.facebook.com";
  if (!/^https:\/\//i.test(direccion) && !delSimulador) throw new Error("Meta devolvió una dirección rara para el archivo");
  if (Number(info.data?.file_size) > MAX_MEDIA) throw new Error("El archivo es demasiado grande (más de 15 MB)");
  const r = await axios.get(direccion, {
    headers: auth, responseType: "arraybuffer", timeout: 60000, maxRedirects: 3,
    maxContentLength: MAX_MEDIA, maxBodyLength: MAX_MEDIA,
  });
  const mimetype = String(info.data?.mime_type || r.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  return { buffer: Buffer.from(r.data), mimetype };
}

/**
 * ¿El aviso del webhook viene de Meta? Meta firma el cuerpo con el secreto de
 * la app (X-Hub-Signature-256: sha256=<hex>).
 */
export function firmaValida(cuerpoCrudo, cabecera, secreto) {
  if (!secreto || !cuerpoCrudo) return false;
  const esperada = "sha256=" + crypto.createHmac("sha256", secreto).update(cuerpoCrudo).digest("hex");
  const a = Buffer.from(String(cabecera || ""));
  const b = Buffer.from(esperada);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
