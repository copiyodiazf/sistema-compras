/**
 * extraerConClaude.js — Extrae datos de archivos (imagen/PDF/Excel) usando Claude Vision API
 * Soporta: image/jpeg, image/png, image/webp, application/pdf, xlsx/xls
 */

import Anthropic from "@anthropic-ai/sdk";
import * as XLSX from "xlsx";

// Cliente creado de forma lazy para que lea la API key DESPUÉS de que dotenv.config() haya corrido
let _client = null;
function getClient() {
  if (!_client) _client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return _client;
}

function esExcel(mimetype) {
  return (
    mimetype.includes("spreadsheet") ||
    mimetype.includes("excel") ||
    mimetype.includes("xlsx") ||
    mimetype.includes("xls") ||
    mimetype === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    mimetype === "application/vnd.ms-excel"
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
 * Construye el array de partes de contenido para Claude según el tipo de archivo.
 */
export function buildContentParts(buffer, mimetype) {
  const norm = mimetype.split(";")[0].trim().toLowerCase();

  if (norm.startsWith("image/")) {
    const validTypes = ["image/jpeg", "image/png", "image/gif", "image/webp"];
    const imgType = validTypes.includes(norm) ? norm : "image/jpeg";
    return [
      {
        type: "image",
        source: { type: "base64", media_type: imgType, data: buffer.toString("base64") },
      },
    ];
  }

  if (norm === "application/pdf") {
    return [
      {
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data: buffer.toString("base64") },
      },
    ];
  }

  if (esExcel(norm)) {
    const texto = excelATexto(buffer);
    return [{ type: "text", text: `Contenido de la planilla Excel:\n\n${texto}` }];
  }

  return [{ type: "text", text: buffer.toString("utf8") }];
}

/**
 * Extrae precios de un presupuesto de proveedor (imagen/PDF) usando Claude.
 * @param {Buffer} buffer
 * @param {string} mimetype
 * @param {Array} notaItems - [{id, descripcion, cantidad, unidad}]
 * @returns {{ ok, tiene_iva, precios: [{nota_pedido_item_id, precio_unitario, precio_con_iva, confianza, observaciones}], razon? }}
 */
export async function extraerPresupuestoClaude(buffer, mimetype, notaItems) {
  if (!process.env.ANTHROPIC_API_KEY) {
    return {
      ok: false,
      razon: "Para procesar PDF/imágenes configure ANTHROPIC_API_KEY en el archivo .env del servidor",
    };
  }

  const listaItems = notaItems
    .map((i) => `  - ID:${i.id} | ${i.descripcion} | ${i.cantidad} ${i.unidad}`)
    .join("\n");

  const prompt = `Sos un asistente que extrae precios de presupuestos de materiales de construcción argentinos.

Los ítems que necesitamos cotizar son:
${listaItems}

Analizá el documento adjunto y extraé el precio unitario, la cantidad y el total de cada ítem.
Respondé ÚNICAMENTE con un JSON válido, sin texto adicional:
{
  "tiene_iva_discriminado": true | false,
  "precios": [
    {
      "nota_pedido_item_id": <número ID del ítem>,
      "precio_unitario_texto": "<precio unitario como número sin separador de miles, punto como decimal, máx 2 decimales. Ej: '168,219.91' o '168.219,91' → '168219.91'>",
      "cantidad_texto": "<solo el número entero de la columna CANTIDAD, sin texto extra. Ej: 'x6.00 Unid.' → '6', '2.430,00' → '2430'>",
      "total_fila_texto": "<total de esa fila sin separador de miles, punto como decimal, máx 2 decimales. Ej: '1,009,319.49' o '1.009.319,49' → '1009319.49'>",
      "confianza": "alta" | "media" | "baja",
      "observaciones": "<descripción breve de cómo lo encontraste, opcional>"
    }
  ],
  "moneda": "ARS" | "USD" | "desconocido"
}

PASO 1 — identificar columnas del encabezado de la tabla:
- Columna CANTIDAD: buscá encabezados como "Cant", "Cant.", "Cantidad", "Cant Pedida", "Cant Cotizada", "Q", "Qty", "Unidades", "Un.", "Unds", "Nro.", "N°", o cualquier columna numérica antes de la descripción
- Columna PRECIO UNITARIO: buscá "P.Unit.", "P. Unit.", "Precio Unit.", "Precio Unitario", "Unitario", "Precio", "Costo Unit."
- Columna TOTAL: buscá "Total", "Importe", "Subtotal", "Monto"

PASO 2 — para cada fila de ítem, extraé los tres valores:
- "precio_unitario_texto": valor de la columna PRECIO UNITARIO de ESA fila — NUNCA el valor de la columna Total
- "total_fila_texto": valor de la columna TOTAL/IMPORTE de ESA fila — SIEMPRE completar este campo
- "cantidad_texto": copiá EXACTAMENTE el número de la columna CANTIDAD de esa fila:
  1. Identificá la columna CANTIDAD por su encabezado (Cant, Cantidad, Q, Qty, Nro, N°, etc.)
  2. Copiá el número de ESA columna para ESA fila — NO uses números del nombre del producto
  3. Ejemplo CORRECTO: fila "| 2430 | Perfil C 140x60x20 | $1.500,00 | $3.645.000,00 |"
     → cantidad_texto="2430" (el número de la columna Cant)
     → Los "140", "60", "20" son dimensiones del perfil, NO la cantidad
  4. Si no hay columna de cantidad visible: dejá el campo en blanco o poné "1"
  5. NO recalcules la cantidad aunque parezca no coincidir con el total — el servidor lo verifica

PASO 3 — IVA:
- "tiene_iva_discriminado": true si en la parte inferior del documento hay una línea "IVA", "IVA 21%", "21%" DESPUÉS del subtotal (los precios de ítems son SIN IVA)

Reglas generales:
- Solo incluí ítems individuales — NO incluyas filas de Total, Subtotal, Gran Total, Neto, IVA
- Si un ítem de la lista NO aparece en el documento con precio visible, NO lo incluyas en "precios" (no inventes precio)
- "confianza": alta=precio visible claramente y total coincide, media=precio estimado, baja=poco legible o inferido
- Si no encontrás precios: { "tiene_iva_discriminado": false, "precios": [], "moneda": "desconocido" }`;

  try {
    const contentParts = buildContentParts(buffer, mimetype);
    contentParts.push({ type: "text", text: prompt });

    const response = await getClient().messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 2000,
      messages: [{ role: "user", content: contentParts }],
    });

    const texto = response.content[0]?.text || "";
    const jsonMatch = texto.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return { ok: false, razon: "Claude no devolvió JSON válido" };

    const parsed = JSON.parse(jsonMatch[0]);
    return {
      ok: true,
      tiene_iva: !!parsed.tiene_iva_discriminado,
      precios: parsed.precios || [],
      moneda: parsed.moneda || "ARS",
    };
  } catch (err) {
    console.error("⛔ extraerPresupuestoClaude:", err.message);
    return { ok: false, razon: err.message };
  }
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

    const response = await getClient().messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 2000,
      messages: [{ role: "user", content: contentParts }],
    });

    const texto = response.content[0]?.text || "";
    const jsonMatch = texto.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return { ok: false, razon: "Claude no devolvió JSON válido" };

    const parsed = JSON.parse(jsonMatch[0]);
    return { ok: true, items: parsed.items || [] };
  } catch (err) {
    console.error("⛔ extraerNotaClaude:", err.message);
    return { ok: false, razon: err.message };
  }
}

/**
 * Extrae precios de múltiples archivos (imágenes/PDFs) de un mismo presupuesto
 * enviándolos todos en UNA sola llamada a Claude, para que vea el contexto completo.
 * @param {Array<{buffer: Buffer, mimetype: string}>} archivos
 * @param {Array} notaItems
 * @returns {{ ok, tiene_iva, precios, razon? }}
 */
export async function extraerPresupuestoClaudeMultiple(archivos, notaItems) {
  if (!process.env.ANTHROPIC_API_KEY) {
    return {
      ok: false,
      razon: "Para procesar PDF/imágenes configure ANTHROPIC_API_KEY en el archivo .env del servidor",
    };
  }

  const listaItems = notaItems
    .map((i) => `  - ID:${i.id} | ${i.descripcion} | ${i.cantidad} ${i.unidad}`)
    .join("\n");

  const prompt = `Sos un asistente que extrae precios de presupuestos de materiales de construcción argentinos.

Los ítems que necesitamos cotizar son:
${listaItems}

Analizá TODOS los documentos adjuntos (son páginas del mismo presupuesto) y extraé el precio unitario, la cantidad y el total de cada ítem.
Respondé ÚNICAMENTE con un JSON válido, sin texto adicional:
{
  "tiene_iva_discriminado": true | false,
  "precios": [
    {
      "nota_pedido_item_id": <número ID del ítem>,
      "precio_unitario_texto": "<precio unitario como número sin separador de miles, punto como decimal, máx 2 decimales. Ej: '168,219.91' o '168.219,91' → '168219.91'>",
      "cantidad_texto": "<solo el número entero de la columna CANTIDAD, sin texto extra. Ej: 'x6.00 Unid.' → '6', '2.430,00' → '2430'>",
      "total_fila_texto": "<total de esa fila sin separador de miles, punto como decimal, máx 2 decimales. Ej: '1,009,319.49' o '1.009.319,49' → '1009319.49'>",
      "confianza": "alta" | "media" | "baja",
      "observaciones": "<descripción breve de cómo lo encontraste, opcional>"
    }
  ],
  "moneda": "ARS" | "USD" | "desconocido"
}

PASO 1 — identificar columnas del encabezado de la tabla:
- Columna CANTIDAD: buscá encabezados como "Cant", "Cant.", "Cantidad", "Cant Pedida", "Cant Cotizada", "Q", "Qty", "Unidades", "Un.", "Unds", "Nro.", "N°", o cualquier columna numérica antes de la descripción
- Columna PRECIO UNITARIO: buscá "P.Unit.", "P. Unit.", "Precio Unit.", "Precio Unitario", "Unitario", "Precio", "Costo Unit."
- Columna TOTAL: buscá "Total", "Importe", "Subtotal", "Monto"

PASO 2 — para cada fila de ítem, extraé los tres valores:
- "precio_unitario_texto": valor de la columna PRECIO UNITARIO de ESA fila — NUNCA el valor de la columna Total
- "total_fila_texto": valor de la columna TOTAL/IMPORTE de ESA fila — SIEMPRE completar este campo
- "cantidad_texto": copiá EXACTAMENTE el número de la columna CANTIDAD de esa fila:
  1. Identificá la columna CANTIDAD por su encabezado (Cant, Cantidad, Q, Qty, Nro, N°, etc.)
  2. Copiá el número de ESA columna para ESA fila — NO uses números del nombre del producto
  3. Ejemplo CORRECTO: fila "| 2430 | Perfil C 140x60x20 | $1.500,00 | $3.645.000,00 |"
     → cantidad_texto="2430" (el número de la columna Cant)
     → Los "140", "60", "20" son dimensiones del perfil, NO la cantidad
  4. Si no hay columna de cantidad visible: dejá el campo en blanco o poné "1"
  5. NO recalcules la cantidad aunque parezca no coincidir con el total — el servidor lo verifica

PASO 3 — IVA:
- "tiene_iva_discriminado": true si en la parte inferior del documento hay una línea "IVA", "IVA 21%", "21%" DESPUÉS del subtotal (los precios de ítems son SIN IVA)

Reglas generales:
- Solo incluí ítems individuales — NO incluyas filas de Total, Subtotal, Gran Total, Neto, IVA
- Si un ítem de la lista NO aparece en el documento con precio visible, NO lo incluyas en "precios" (no inventes precio)
- "confianza": alta=precio visible claramente y total coincide, media=precio estimado, baja=poco legible o inferido
- Si no encontrás precios: { "tiene_iva_discriminado": false, "precios": [], "moneda": "desconocido" }`;

  try {
    // Construir todas las partes de contenido (todas las páginas del presupuesto)
    const contentParts = [];
    for (const archivo of archivos) {
      const partes = buildContentParts(archivo.buffer, archivo.mimetype);
      contentParts.push(...partes);
    }
    contentParts.push({ type: "text", text: prompt });

    const response = await getClient().messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 8000,
      messages: [{ role: "user", content: contentParts }],
    });

    const texto = response.content[0]?.text || "";
    const jsonMatch = texto.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return { ok: false, razon: "Claude no devolvió JSON válido" };

    const parsed = JSON.parse(jsonMatch[0]);
    console.log("[Claude RAW] tiene_iva:", parsed.tiene_iva_discriminado, "| items:", parsed.precios?.length);
    (parsed.precios || []).forEach(p => {
      console.log(`  ID:${p.nota_pedido_item_id} precio_txt="${p.precio_unitario_texto}" cant_txt="${p.cantidad_texto}" total_txt="${p.total_fila_texto}" conf="${p.confianza}"`);
    });
    return {
      ok: true,
      tiene_iva: !!parsed.tiene_iva_discriminado,
      precios: parsed.precios || [],
      moneda: parsed.moneda || "ARS",
    };
  } catch (err) {
    console.error("⛔ extraerPresupuestoClaudeMultiple:", err.message);
    return { ok: false, razon: err.message };
  }
}

export { esExcel };
