/**
 * extraerConClaude.js — lo común para mandarle archivos a la IA (imagen, PDF,
 * planilla) y la lectura de una nota de pedido en foto o PDF.
 *
 * La lectura de los presupuestos de los proveedores está en
 * utils/leerPresupuesto.js (circuito nuevo, 02/12/2026).
 */

import Anthropic from "@anthropic-ai/sdk";
import * as XLSX from "xlsx";

// El cliente se crea la primera vez que se usa, para que lea la clave DESPUÉS
// de que dotenv cargó el .env. ANTHROPIC_BASE_URL (lo lee el SDK) solo se usa
// en las pruebas, para hablar con una IA de mentira.
let _client = null;
export function clienteClaude() {
  if (!_client) _client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return _client;
}

function esExcel(mimetype) {
  const m = String(mimetype || "");
  return (
    m.includes("spreadsheet") ||
    m.includes("excel") ||
    m.includes("xlsx") ||
    m.includes("xls") ||
    m === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    m === "application/vnd.ms-excel"
  );
}

function excelATexto(buffer) {
  const wb = XLSX.read(buffer, { type: "buffer" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const data = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });
  return data
    .filter((row) => row.some((c) => c !== null && c !== ""))
    .map((row) => row.join(" | "))
    .join("\n");
}

/**
 * Las partes del mensaje para la IA según el tipo de archivo: una imagen, un
 * documento PDF, o el texto (las planillas se pasan a texto).
 */
export function buildContentParts(buffer, mimetype) {
  const norm = String(mimetype || "").split(";")[0].trim().toLowerCase();

  if (norm.startsWith("image/")) {
    const validTypes = ["image/jpeg", "image/png", "image/gif", "image/webp"];
    const imgType = validTypes.includes(norm) ? norm : "image/jpeg";
    return [{ type: "image", source: { type: "base64", media_type: imgType, data: buffer.toString("base64") } }];
  }

  if (norm === "application/pdf") {
    return [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: buffer.toString("base64") } }];
  }

  if (esExcel(norm)) {
    return [{ type: "text", text: `Contenido de la planilla Excel:\n\n${excelATexto(buffer)}` }];
  }

  return [{ type: "text", text: buffer.toString("utf8") }];
}

/** El texto de la respuesta, juntando solo los bloques de texto (puede empezar con bloques de razonamiento). */
export function textoDeRespuesta(respuesta) {
  return (respuesta?.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
}

/**
 * Extrae lista de materiales de una nota de pedido (imagen/PDF) usando Claude.
 * @param {Buffer} buffer
 * @param {string} mimetype
 * @returns {{ ok, items: [{descripcion, cantidad, unidad}], razon? }}
 */
export async function extraerNotaClaude(buffer, mimetype) {
  if (!process.env.ANTHROPIC_API_KEY) {
    return {
      ok: false,
      razon: "Para procesar PDF/imágenes configure ANTHROPIC_API_KEY en el archivo .env del servidor",
    };
  }

  const prompt = `Sos un asistente que extrae listas de materiales de construcción de documentos.

Analizá el documento adjunto (puede ser una nota de pedido, listado, foto o PDF escaneado).
Extraé ÚNICAMENTE los materiales/ítems con sus cantidades y unidades.

Respondé SOLO con JSON válido, sin texto adicional:
{
  "items": [
    { "descripcion": "nombre del material", "cantidad": 5, "unidad": "m2", "rubro_sugerido": "Hormigón y Mampostería" }
  ]
}

Reglas:
- No incluyas filas de totales, subtotales, encabezados ni títulos
- Si no hay unidad clara, usá "un"
- Si no hay cantidad, usá 1
- La descripción debe ser el nombre del material tal como aparece en el documento
- "rubro_sugerido": el rubro de construcción más apropiado para el material. Usá uno de estos: "Hormigón y Mampostería", "Revestimientos", "Pinturas", "Sanitaria y Plomería", "Electricidad", "Ferretería", "Estructuras Metálicas", "Impermeabilización", "Aislaciones", "Carpintería", o "General" si no encaja en ninguno
- Si el documento no contiene materiales: { "items": [] }`;

  try {
    const contentParts = buildContentParts(buffer, mimetype);
    contentParts.push({ type: "text", text: prompt });

    const response = await clienteClaude().messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 2000,
      messages: [{ role: "user", content: contentParts }],
    });

    const texto = textoDeRespuesta(response);
    const jsonMatch = texto.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return { ok: false, razon: "Claude no devolvió JSON válido" };

    const parsed = JSON.parse(jsonMatch[0]);
    return { ok: true, items: parsed.items || [] };
  } catch (err) {
    console.error("⛔ extraerNotaClaude:", err.message);
    return { ok: false, razon: err.message };
  }
}

export { esExcel };
