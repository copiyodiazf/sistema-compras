import xlsx from "xlsx";
import { buscarEncabezado, calcularSimilitud } from "./parsearPresupuesto.js";
import { extraerNotaClaude, esExcel } from "./extraerConClaude.js";

/**
 * Sugiere un rubro de construcción basándose en la descripción del ítem.
 * Exportado para reutilizar desde la ruta de notas-pedido.
 */
export function sugerirRubroLocal(desc) {
  const d = desc.toLowerCase();
  if (/cemento|arena|piedra|ladrillo|bloque|hormig|mortero|hierro|malla|cal\b/.test(d)) return "Hormigón y Mampostería";
  if (/cerámic|porcellan|azulejo|revestim|piso\b|pastina|adhesivo|baldos/.test(d)) return "Revestimientos";
  if (/pintura|látex|esmalte|enduido|fijador|sellador|barniz/.test(d)) return "Pinturas";
  if (/caño\s*pvc|caño\s*presi|sanitari|plomer|inodoro|lavatorio|canilla|llave de paso|desagüe|pileta/.test(d)) return "Sanitaria y Plomería";
  if (/cable\b|eléctric|tablero|disyuntor|tomacorriente|corrugado|interruptor/.test(d)) return "Electricidad";
  if (/tornillo|tarugo|clavo\b|bisagra|candado|cerradura|ferret|alambre/.test(d)) return "Ferretería";
  if (/perfil\s*c\b|chapa\s*acan|soldadura|perno\b|estructura.*metal|viga\b|columna/.test(d)) return "Estructuras Metálicas";
  if (/membrana|hidrófug|impermeab|geomembr/.test(d)) return "Impermeabilización";
  if (/poliestieno|lana de vidrio|barrera.*vapor|aisla/.test(d)) return "Aislaciones";
  if (/puerta|marco\b|ventana|madera|carpinter|pino\b|mdf\b|entablado/.test(d)) return "Carpintería";
  return "General";
}

/**
 * Parsea un Excel de nota de pedido y mapea cada ítem contra el glosario.
 * @param {Buffer} buffer - Buffer del archivo Excel
 * @param {Array} glosarioItems - Items del glosario [{id, nombre, unidad, rubro_id, rubro: {nombre}}]
 * @returns {{ items_mapeados, items_no_mapeados, error? }}
 */
export function parsearNotaExcel(buffer, glosarioItems) {
  const wb = xlsx.read(buffer, { type: "buffer" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: "" });

  const headerIdx = buscarEncabezado(rows);
  if (headerIdx === -1) {
    return {
      items_mapeados: [],
      items_no_mapeados: [],
      error: "No se encontró la fila de encabezado (CANT/DESCRIPCION)",
    };
  }

  const headers = rows[headerIdx].map((c) => String(c || "").toLowerCase().trim());
  const descIdx = headers.findIndex((h) =>
    h.includes("descrip") || h.includes("material") || h.includes("detalle")
  );
  const cantIdx = headers.findIndex((h) => h.includes("cant"));

  if (descIdx === -1) {
    return {
      items_mapeados: [],
      items_no_mapeados: [],
      error: "No se encontró columna de descripción",
    };
  }

  const items_mapeados = [];
  const items_no_mapeados = [];
  const UMBRAL = 0.5;

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    const desc = String(row[descIdx] || "").trim();
    if (!desc) continue;

    // Detener al llegar a zona de totales/IVA
    const textoFila = row.map((c) => String(c || "").toLowerCase()).join(" ");
    if (
      textoFila.includes("subtotal") ||
      textoFila.includes("total general") ||
      textoFila.includes("total:") ||
      textoFila.includes("iva") ||
      textoFila.includes("forma de pago")
    )
      break;

    const cantRaw = cantIdx !== -1 ? Number(row[cantIdx]) : NaN;
    const cantidad = cantRaw > 0 ? cantRaw : 1;

    // Fuzzy match contra el glosario
    let mejorMatch = null;
    let mejorScore = 0;

    for (const g of glosarioItems) {
      const score = calcularSimilitud(desc, g.nombre);
      if (score > mejorScore) {
        mejorScore = score;
        mejorMatch = g;
      }
    }

    if (mejorMatch && mejorScore >= UMBRAL) {
      items_mapeados.push({
        glosario_id: mejorMatch.id,
        nombre_glosario: mejorMatch.nombre,
        rubro_id: mejorMatch.rubro_id,
        rubro_nombre: mejorMatch.rubro?.nombre || "",
        unidad: mejorMatch.unidad,
        cantidad,
        descripcion_excel: desc,
        confianza: Math.round(mejorScore * 100),
      });
    } else {
      items_no_mapeados.push({
        descripcion_excel: desc,
        cantidad,
        unidad: "un",
        rubro_sugerido: sugerirRubroLocal(desc),
        confianza: mejorMatch ? Math.round(mejorScore * 100) : 0,
        sugerencia: mejorMatch
          ? {
              glosario_id: mejorMatch.id,
              nombre: mejorMatch.nombre,
              rubro_id: mejorMatch.rubro_id,
              rubro_nombre: mejorMatch.rubro?.nombre || "",
              unidad: mejorMatch.unidad,
            }
          : null,
      });
    }
  }

  return { items_mapeados, items_no_mapeados };
}

/**
 * Parsea cualquier tipo de archivo (Excel, PDF, imagen) y mapea materiales contra el glosario.
 * Para Excel usa parser local; para PDF/imagen usa Claude Vision API.
 * @param {Buffer} buffer
 * @param {string} mimetype
 * @param {Array} glosarioItems - [{id, nombre, unidad, rubro_id, rubro: {nombre}}]
 * @returns {Promise<{items_mapeados, items_no_mapeados, error?}>}
 */
export async function parsearNotaArchivo(buffer, mimetype, glosarioItems) {
  // Excel → usar parser local
  if (esExcel(mimetype)) {
    return parsearNotaExcel(buffer, glosarioItems);
  }

  // PDF / imagen → Claude extrae descripciones + cantidades, luego fuzzy match local
  const resultado = await extraerNotaClaude(buffer, mimetype);
  if (!resultado.ok) {
    return { items_mapeados: [], items_no_mapeados: [], error: resultado.razon };
  }

  const { items } = resultado;
  const items_mapeados = [];
  const items_no_mapeados = [];
  const UMBRAL = 0.5;

  for (const row of items) {
    const desc = String(row.descripcion || "").trim();
    if (!desc) continue;
    const cantidad = Number(row.cantidad) > 0 ? Number(row.cantidad) : 1;

    let mejorMatch = null;
    let mejorScore = 0;

    for (const g of glosarioItems) {
      const score = calcularSimilitud(desc, g.nombre);
      if (score > mejorScore) { mejorScore = score; mejorMatch = g; }
    }

    if (mejorMatch && mejorScore >= UMBRAL) {
      items_mapeados.push({
        glosario_id: mejorMatch.id,
        nombre_glosario: mejorMatch.nombre,
        rubro_id: mejorMatch.rubro_id,
        rubro_nombre: mejorMatch.rubro?.nombre || "",
        unidad: row.unidad || mejorMatch.unidad,
        cantidad,
        descripcion_excel: desc,
        confianza: Math.round(mejorScore * 100),
      });
    } else {
      items_no_mapeados.push({
        descripcion_excel: desc,
        cantidad,
        unidad: row.unidad || "un",
        rubro_sugerido: row.rubro_sugerido || sugerirRubroLocal(desc),
        confianza: mejorMatch ? Math.round(mejorScore * 100) : 0,
        sugerencia: mejorMatch
          ? { glosario_id: mejorMatch.id, nombre: mejorMatch.nombre, rubro_id: mejorMatch.rubro_id, rubro_nombre: mejorMatch.rubro?.nombre || "", unidad: mejorMatch.unidad }
          : null,
      });
    }
  }

  return { items_mapeados, items_no_mapeados };
}
