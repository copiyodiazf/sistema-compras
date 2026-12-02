// Un Meta y una IA de mentira para las pruebas: el servidor de Compras les
// habla como si fueran los de verdad (WHATSAPP_GRAPH_URL y ANTHROPIC_BASE_URL
// apuntan acá), y las pruebas miran qué les pidió. Nada sale a internet.
import http from "http";
import crypto from "crypto";

function leerCuerpo(req) {
  return new Promise((resolve) => {
    const partes = [];
    req.on("data", (d) => partes.push(d));
    req.on("end", () => resolve(Buffer.concat(partes)));
  });
}

const json = (res, status, cuerpo) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(cuerpo));
};

// ── La IA ────────────────────────────────────────────────────────────────
//
// Contesta lo que diga la marca IA_SIMULADA:{...} que venga en el documento
// (los "PDF" de las pruebas son texto) o en el mensaje del proveedor. La marca
// trae lo que contesta cada modelo: { "haiku": <lectura>, "sonnet": <lectura> }
// (o una sola lectura para los dos); "JSON_ROTO" contesta algo que no es JSON.
// Sin marca, una lectura vacía.

export const MARCA_IA = "IA_SIMULADA:";

/** Una lectura completa (todos los campos del esquema), con lo que se cambie. */
export function lectura(cambios = {}) {
  return {
    codigo_pedido: null, moneda: "ARS", iva: "no_dice", precios: [], renglones_sin_aparear: [],
    total_lista_texto: null, total_lista_incluye_iva: null, descuento_porcentaje_texto: null, descuento_monto_texto: null,
    total_final_texto: null, total_final_incluye_iva: null, forma_pago: null, plazo_entrega: null, validez: null,
    flete: "no_dice", flete_monto_texto: null, observaciones: null, confianza: "alta", confianza_motivo: "Se lee claro.",
    ...cambios,
  };
}

/** Un renglón de precio de la lectura. */
export const precio = (renglon_id, unitario, total, cantidad = null) => ({
  renglon_id, descripcion_en_documento: `renglón ${renglon_id}`, cantidad_texto: cantidad === null ? null : String(cantidad),
  precio_unitario_texto: String(unitario), total_renglon_texto: total === null ? null : String(total), confianza: "alta",
});

/** El "PDF" de un presupuesto de prueba: texto con la marca. */
export const presupuesto = (porModelo, texto = "Presupuesto de prueba") => Buffer.from(`%PDF-1.4\n${texto}\n${MARCA_IA}${JSON.stringify(porModelo)}\n%%EOF`);

function textoDelPedido(cuerpo) {
  const partes = [];
  for (const m of cuerpo.messages || []) {
    for (const c of Array.isArray(m.content) ? m.content : [{ type: "text", text: m.content }]) {
      if (c.type === "text") partes.push(c.text);
      else if (c.source?.type === "base64") partes.push(Buffer.from(c.source.data, "base64").toString("utf8"));
    }
  }
  return partes.join("\n");
}

function marcaEn(texto) {
  const i = texto.indexOf(MARCA_IA);
  if (i < 0) return null;
  const resto = texto.slice(i + MARCA_IA.length);
  // El JSON termina donde termina la línea.
  const linea = resto.split("\n")[0];
  try { return JSON.parse(linea); } catch { return null; }
}

export function simuladorIA(puerto) {
  const pedidos = [];
  const servidor = http.createServer(async (req, res) => {
    const cuerpo = JSON.parse((await leerCuerpo(req)).toString("utf8") || "{}");
    if (req.method !== "POST" || !req.url.startsWith("/v1/messages")) return json(res, 404, { error: { type: "not_found", message: "no" } });
    pedidos.push({ cuerpo, cabeceras: req.headers });
    const marca = marcaEn(textoDelPedido(cuerpo));
    const familia = /haiku/.test(cuerpo.model) ? "haiku" : /sonnet/.test(cuerpo.model) ? "sonnet" : "otro";
    let datos = marca && (marca.haiku !== undefined || marca.sonnet !== undefined) ? marca[familia] : marca;
    if (datos === undefined || datos === null) datos = lectura({ confianza_motivo: "No hay precios." });
    const texto = datos === "JSON_ROTO" ? "esto no es un JSON {" : JSON.stringify(datos);
    json(res, 200, {
      id: `msg_${pedidos.length}`, type: "message", role: "assistant", model: cuerpo.model,
      // Como los modelos nuevos: primero un bloque de razonamiento (vacío), después el texto.
      content: [{ type: "thinking", thinking: "", signature: "simulada" }, { type: "text", text: texto }],
      stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 100, output_tokens: 50 },
    });
  });
  return new Promise((resolve) => servidor.listen(puerto, "127.0.0.1", () => resolve({ pedidos, cerrar: () => servidor.close() })));
}

// ── Meta (WhatsApp Cloud API) ────────────────────────────────────────────

export function simuladorMeta(puerto, { token }) {
  const estado = { subidos: [], mensajes: [], medios: new Map(), fallarA: new Set(), sinAutorizacion: 0 };
  let n = 0;
  const servidor = http.createServer(async (req, res) => {
    const cuerpo = await leerCuerpo(req);
    if (req.headers.authorization !== `Bearer ${token}`) {
      estado.sinAutorizacion++;
      return json(res, 401, { error: { message: "Invalid OAuth access token.", code: 190 } });
    }
    const ruta = req.url.split("?")[0].split("/").filter(Boolean);
    // POST /vXX/{phone_id}/media
    if (req.method === "POST" && ruta[2] === "media") {
      estado.subidos.push({ largo: cuerpo.length, tipo: req.headers["content-type"], tienePdf: cuerpo.includes(Buffer.from("%PDF")) });
      return json(res, 200, { id: `media-${++n}` });
    }
    // POST /vXX/{phone_id}/messages
    if (req.method === "POST" && ruta[2] === "messages") {
      const m = JSON.parse(cuerpo.toString("utf8"));
      estado.mensajes.push(m);
      if (estado.fallarA.has(m.to)) {
        return json(res, 400, { error: { message: "(#131026) Message undeliverable", type: "OAuthException", code: 131026 } });
      }
      return json(res, 200, { messaging_product: "whatsapp", contacts: [{ input: m.to, wa_id: m.to }], messages: [{ id: `wamid.prueba${++n}` }] });
    }
    // GET /descargas/{id}: el archivo
    if (req.method === "GET" && ruta[0] === "descargas") {
      const medio = estado.medios.get(ruta[1]);
      if (!medio) return json(res, 404, { error: { message: "no está" } });
      res.writeHead(200, { "Content-Type": medio.mime });
      return res.end(medio.buffer);
    }
    // GET /vXX/{media_id}: dónde está el archivo
    if (req.method === "GET" && ruta.length === 2) {
      const medio = estado.medios.get(ruta[1]);
      if (!medio) return json(res, 404, { error: { message: "Unsupported get request", code: 100 } });
      return json(res, 200, { url: `http://127.0.0.1:${puerto}/descargas/${ruta[1]}`, mime_type: medio.mime, file_size: medio.buffer.length, id: ruta[1], messaging_product: "whatsapp" });
    }
    json(res, 404, { error: { message: "ruta desconocida" } });
  });
  return new Promise((resolve) => servidor.listen(puerto, "127.0.0.1", () => resolve({ ...estado, estado, cerrar: () => servidor.close() })));
}

/** El aviso que manda Meta al webhook cuando un proveedor escribe. */
export function avisoDeMeta(mensajes, statuses = []) {
  return {
    object: "whatsapp_business_account",
    entry: [{ id: "WABA", changes: [{ field: "messages", value: {
      messaging_product: "whatsapp", metadata: { display_phone_number: "5493850000000", phone_number_id: "123456" },
      contacts: mensajes.map((m) => ({ profile: { name: "Proveedor" }, wa_id: m.from })),
      messages: mensajes.map((m, i) => ({ id: `wamid.entrante.${Date.now()}.${i}.${Math.random()}`, timestamp: String(Math.floor(Date.now() / 1000)), ...m })),
      ...(statuses.length ? { statuses } : {}),
    } }] }],
  };
}

/** La firma de Meta: sha256=<hmac del cuerpo con el secreto de la app>. */
export const firmar = (cuerpo, secreto) => "sha256=" + crypto.createHmac("sha256", secreto).update(cuerpo).digest("hex");
