import xlsx from "xlsx";
import { extraerPresupuestoClaude, extraerPresupuestoClaudeMultiple, esExcel } from "./extraerConClaude.js";

/**
 * Parsea un número en formato argentino (punto=miles, coma=decimal) o estándar JS.
 * "388.820,76" → 388820.76 | "1.200.000,00" → 1200000 | "388820.76" → 388820.76
 */
export function parsearNumeroArgentino(valor) {
  if (valor === null || valor === undefined) return 0;
  const str = String(valor).trim().replace(/\$\s?/g, "").replace(/\s/g, "");
  if (!str) return 0;

  // Formato argentino: coma como separador decimal
  if (str.includes(",")) {
    const idx = str.lastIndexOf(",");
    const parteDecimal = str.substring(idx + 1);
    const parteEntera = str.substring(0, idx).replace(/\./g, "");
    const num = parseFloat(`${parteEntera}.${parteDecimal}`);
    return isNaN(num) ? 0 : Math.round(num * 100) / 100;
  }

  // Solo puntos: si hay exactamente un punto con ≤2 dígitos después → decimal estándar
  if (str.includes(".")) {
    const partes = str.split(".");
    const ultima = partes[partes.length - 1];
    if (partes.length === 2 && ultima.length <= 2) {
      return Math.round(parseFloat(str) * 100) / 100;
    }
    // Múltiples puntos o grupo de 3 → separadores de miles
    return parseFloat(str.replace(/\./g, "")) || 0;
  }

  return parseFloat(str) || 0;
}

/**
 * Resuelve la cantidad del presupuesto con tres estrategias en orden:
 * 1. Usar cantidad_texto que devolvió Claude (si es > 0 y > 1 claramente)
 * 2. Si cantidad es 1 (posible default) y hay total_fila_texto → derivar: total ÷ precio_unitario_raw
 * 3. Fallback a la cantidad de la nota de pedido
 *
 * @param {string} cantidad_texto - Texto de cantidad que devolvió Claude
 * @param {string} total_fila_texto - Texto del total de la fila que devolvió Claude
 * @param {number} pUnitRaw - Precio unitario RAW (antes de ajuste IVA), para derivar cantidad
 * @param {number} cantNota - Cantidad de la nota de pedido (fallback)
 * @returns {number}
 */
function resolverCantidad(cantidad_texto, total_fila_texto, pUnitRaw, cantNota) {
  const cantClaude = parsearNumeroArgentino(cantidad_texto);

  const cantNV = Number(cantNota) || 1;

  // ESTRATEGIA 1 (prioritaria): derivar matemáticamente total ÷ precio
  if (total_fila_texto && pUnitRaw > 0) {
    const totalFila = parsearNumeroArgentino(total_fila_texto);
    if (totalFila > 0) {
      const cantDerived = totalFila / pUnitRaw;
      if (cantDerived > 0.95) {
        const cantRedondeada = Math.round(cantDerived); // cantidades siempre enteras

        // PRIORIDAD: si Claude y la nota coinciden en la cantidad pero el cálculo
        // matemático difiere, el precio leído está mal (ej: columna angosta lo cortó).
        // Confiar en Claude+nota que son dos fuentes independientes que coinciden.
        if (
          cantClaude > 0 &&
          Math.abs(cantClaude - cantNV) <= Math.max(1, cantNV * 0.05) &&
          cantRedondeada !== Math.round(cantClaude)
        ) {
          console.log(`  [qty] Claude(${cantClaude})≈nota(${cantNV}) pero math=${cantRedondeada} → precio leído dudoso → uso ${Math.round(cantClaude)}`);
          return Math.round(cantClaude);
        }

        if (cantClaude > 0) {
          const factor = Math.max(cantClaude, cantRedondeada) / Math.min(cantClaude, cantRedondeada);

          if (factor > 10) {
            // Gran desacuerdo: usar el más cercano a la nota
            const diffClaude = Math.abs(cantClaude - cantNV);
            const diffMath = Math.abs(cantRedondeada - cantNV);
            if (diffClaude <= diffMath) {
              console.log(`  [qty] Desacuerdo ${Math.round(factor)}x: math=${cantRedondeada} vs Claude=${cantClaude} → Claude≈nota(${cantNV}) → uso Claude`);
              return Math.round(cantClaude);
            }
            console.log(`  [qty] Desacuerdo ${Math.round(factor)}x: math=${cantRedondeada} vs Claude=${cantClaude} → Math≈nota(${cantNV}) → uso math`);
          } else {
            // Math y Claude acuerdan aprox. Sanity check: si resultado >> nota, el precio fue mal leído
            if (cantRedondeada > cantNV * 100) {
              console.log(`  [qty] Math≈Claude=${cantRedondeada} >> nota(${cantNV}) x${Math.round(cantRedondeada/cantNV)} → precio leído mal → uso nota`);
              return cantNV;
            }
            const coinciden = Math.abs(cantClaude - cantRedondeada) / Math.max(cantRedondeada, 1) < 0.05;
            console.log(`  [qty] Math=${cantRedondeada} | Claude=${cantClaude} | ${coinciden ? '✓' : 'math gana'}`);
          }
        } else {
          if (cantRedondeada > cantNV * 100) {
            console.log(`  [qty] Math=${cantRedondeada} >> nota(${cantNV}) → uso nota`);
            return cantNV;
          }
          console.log(`  [qty] Math=${cantRedondeada} (sin qty Claude)`);
        }
        return cantRedondeada;
      }
    }
  }

  // Sin total_fila: usar Claude o fallback nota
  if (cantClaude > 0) return Math.round(cantClaude);
  console.log(`  [qty] Fallback nota: ${cantNV}`);
  return cantNV;
}

/**
 * Corrige el precio si Claude lo devolvió con un factor de escala incorrecto.
 * Ocurre cuando el presupuesto usa 3 decimales (ej: "388.820,760") y Claude
 * devuelve "388.820.760" (reemplaza coma por punto), que nuestro parser lee como 388.820.760
 * en vez de 388.820,760 → 1000× demasiado alto.
 *
 * Verifica: si precio × cantidad_claude ≈ 1000 × total_fila → precio está 1000× inflado
 */
function corregirEscalaPrecio(pUnitRaw, total_fila_texto, cantidad_texto) {
  if (!pUnitRaw || !total_fila_texto || !cantidad_texto) return pUnitRaw;
  const totalFila = parsearNumeroArgentino(total_fila_texto);
  const cantClaude = parsearNumeroArgentino(cantidad_texto);
  if (totalFila <= 0 || cantClaude <= 0) return pUnitRaw;

  const ratio = (pUnitRaw * cantClaude) / totalFila;
  // Si precio × cantidad >> total, el precio está inflado por un factor de escala
  // Ratio > 100 indica que precio × qty es al menos 100× el total → siempre incorrecto
  if (ratio > 100) {
    const pCorregido = pUnitRaw / 1000;
    console.log(`  [escala] precio ${pUnitRaw} → ${pCorregido} (ratio=${Math.round(ratio)})`);
    return pCorregido;
  }
  return pUnitRaw;
}

/**
 * Detecta si una descripción corresponde a un total/subtotal del presupuesto (no a un ítem).
 */
function esTotalOSubtotal(texto) {
  if (!texto) return false;
  const t = texto.toLowerCase().trim();
  return /^(total|subtotal|sub\s*total|gran\s*total|neto|importe\s*total|monto\s*total)/.test(t);
}

/**
 * Fuzzy match entre descripción del archivo y descripción del item de nota.
 * Retorna un score entre 0 y 1.
 */
export function calcularSimilitud(a, b) {
  const na = a.toLowerCase().trim();
  const nb = b.toLowerCase().trim();
  if (na === nb) return 1.0;
  if (na.includes(nb) || nb.includes(na)) return 0.85;

  // Match por palabras clave (palabras de más de 3 letras)
  const palabrasA = new Set(na.split(/\s+/).filter((w) => w.length > 3));
  const palabrasB = new Set(nb.split(/\s+/).filter((w) => w.length > 3));
  if (palabrasA.size === 0 || palabrasB.size === 0) return 0;

  let coincidencias = 0;
  for (const p of palabrasA) {
    if ([...palabrasB].some((pb) => pb.includes(p) || p.includes(pb))) coincidencias++;
  }
  return coincidencias / Math.max(palabrasA.size, palabrasB.size);
}

/**
 * Detecta si las últimas filas tienen IVA discriminado.
 * Retorna true si el proveedor discrimina IVA (precio SIN IVA + IVA aparte).
 */
function detectarIVA(rows) {
  const ultimas = rows.slice(-12);
  for (const row of ultimas) {
    const texto = row.map((c) => String(c || "").toLowerCase()).join(" ");
    if (texto.includes("iva") || texto.includes("21%") || texto.includes("21 %")) {
      return true;
    }
  }
  return false;
}

/**
 * Busca la fila de encabezado que contiene DESCRIPCION y CANT/PRECIO.
 * Retorna el índice de la fila, o -1 si no se encuentra.
 */
export function buscarEncabezado(rows) {
  const keywords = ["descripcion", "descripción", "cant", "precio", "unitario", "material"];
  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    const texto = rows[i].map((c) => String(c || "").toLowerCase()).join(" ");
    const matches = keywords.filter((k) => texto.includes(k));
    if (matches.length >= 2) return i;
  }
  return -1;
}

/**
 * Parsea un archivo Excel (buffer) y mapea sus ítems contra los notaItems.
 * @param {Buffer} buffer - Buffer del archivo Excel
 * @param {Array} notaItems - Items de la nota de pedido [{id, descripcion, cantidad, unidad}]
 * @returns {{ tiene_iva, formato, items_mapeados, items_no_mapeados }}
 */
export function parsearExcel(buffer, notaItems) {
  const wb = xlsx.read(buffer, { type: "buffer" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: "" });

  const tiene_iva = detectarIVA(rows);
  const formato = tiene_iva ? 2 : 1;

  const headerIdx = buscarEncabezado(rows);
  if (headerIdx === -1) {
    return { tiene_iva, formato, items_mapeados: [], items_no_mapeados: [], error: "No se encontró la fila de encabezado (CANT/DESCRIPCION/PRECIO)" };
  }

  // Identificar columnas por encabezado
  const headers = rows[headerIdx].map((c) => String(c || "").toLowerCase().trim());
  const descIdx = headers.findIndex((h) => h.includes("descrip") || h.includes("material") || h.includes("detalle"));
  const cantIdx = headers.findIndex((h) => h.includes("cant"));
  const precioIdx = headers.findIndex((h) =>
    (h.includes("precio") && (h.includes("unit") || h.includes("unitario"))) ||
    h === "precio" || h === "p.unit" || h === "p. unit"
  );
  const totalIdx = headers.findIndex((h) =>
    h.includes("total") && !h.includes("subtotal") && !h.includes("gran")
  );

  if (descIdx === -1) {
    return { tiene_iva, formato, items_mapeados: [], items_no_mapeados: [], error: "No se encontró columna de descripción" };
  }

  // Zona de totales: últimas filas antes de IVA/TOTAL GENERAL
  const dataRows = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    const desc = String(row[descIdx] || "").trim();
    if (!desc) continue;

    // Detener en zona de totales
    const textoFila = row.map((c) => String(c || "").toLowerCase()).join(" ");
    if (textoFila.includes("subtotal") || textoFila.includes("total general") ||
        textoFila.includes("iva") || textoFila.includes("forma de pago")) break;

    const cant = cantIdx !== -1 ? Number(row[cantIdx] || 0) : 0;
    const precioRaw = precioIdx !== -1 ? Number(row[precioIdx] || 0) : 0;
    const totalRaw = totalIdx !== -1 ? Number(row[totalIdx] || 0) : 0;

    if (!precioRaw && !totalRaw) continue;

    // Si tiene IVA discriminado (formato 2), el precio ya viene sin IVA
    // Si no tiene IVA (formato 1), el precio viene con IVA incluido → dividir por 1.21
    const precio_sin_iva = tiene_iva ? precioRaw : precioRaw / 1.21;
    const total_sin_iva = cant > 0 ? precio_sin_iva * cant : (tiene_iva ? totalRaw : totalRaw / 1.21);
    const precio_con_iva = tiene_iva ? precioRaw * 1.21 : precioRaw;
    const total_con_iva = cant > 0 ? precio_con_iva * cant : (tiene_iva ? totalRaw * 1.21 : totalRaw);

    dataRows.push({ descripcion: desc, cant, precio_sin_iva, total_sin_iva, precio_con_iva, total_con_iva });
  }

  // Mapear contra notaItems
  const items_mapeados = [];
  const items_no_mapeados = [];
  const UMBRAL = 0.5;

  for (const row of dataRows) {
    let mejorMatch = null;
    let mejorScore = 0;

    for (const notaItem of notaItems) {
      const score = calcularSimilitud(row.descripcion, notaItem.descripcion);
      if (score > mejorScore) {
        mejorScore = score;
        mejorMatch = notaItem;
      }
    }

    if (mejorMatch && mejorScore >= UMBRAL) {
      items_mapeados.push({
        nota_pedido_item_id: mejorMatch.id,
        descripcion_nota: mejorMatch.descripcion,
        descripcion_archivo: row.descripcion,
        precio_unitario: Math.round(row.precio_sin_iva * 100) / 100,
        total: Math.round(row.total_sin_iva * 100) / 100,
        precio_con_iva: Math.round(row.precio_con_iva * 100) / 100,
        total_con_iva: Math.round(row.total_con_iva * 100) / 100,
        confianza: Math.round(mejorScore * 100),
        observaciones: "",
      });
    } else {
      items_no_mapeados.push({
        descripcion_archivo: row.descripcion,
        precio_sin_iva: Math.round(row.precio_sin_iva * 100) / 100,
        total_sin_iva: Math.round(row.total_sin_iva * 100) / 100,
        precio_con_iva: Math.round(row.precio_con_iva * 100) / 100,
        total_con_iva: Math.round(row.total_con_iva * 100) / 100,
        confianza: Math.round(mejorScore * 100),
      });
    }
  }

  return { tiene_iva, formato, items_mapeados, items_no_mapeados };
}

/**
 * Parsea cualquier tipo de archivo (Excel, PDF, imagen) y mapea ítems contra notaItems.
 * Para Excel usa parser local; para PDF/imagen usa Claude Vision API.
 * @param {Buffer} buffer
 * @param {string} mimetype - MIME type del archivo
 * @param {Array} notaItems - [{id, descripcion, cantidad, unidad}]
 * @returns {Promise<{tiene_iva, formato, items_mapeados, items_no_mapeados, error?}>}
 */
export async function parsearArchivo(buffer, mimetype, notaItems) {
  // Excel → usar parser local (no requiere API key)
  if (esExcel(mimetype)) {
    return parsearExcel(buffer, notaItems);
  }

  // PDF / imagen → Claude Vision
  const resultado = await extraerPresupuestoClaude(buffer, mimetype, notaItems);
  if (!resultado.ok) {
    return { tiene_iva: false, formato: 1, items_mapeados: [], items_no_mapeados: [], error: resultado.razon };
  }

  const { tiene_iva, precios } = resultado;
  const UMBRAL_CONFIANZA = { alta: 1.0, media: 0.7, baja: 0.4 };

  const items_mapeados = [];
  const items_no_mapeados = [];
  const itemsEncontradosIds = new Set();

  for (const precio of precios) {
    const notaItem = notaItems.find((i) => i.id === precio.nota_pedido_item_id);
    if (!notaItem) continue;

    const confianzaScore = UMBRAL_CONFIANZA[precio.confianza] ?? 0.4;
    // Claude devuelve precio_unitario_texto como string en formato argentino → parsear en backend
    const pUnitRawBruto = parsearNumeroArgentino(precio.precio_unitario_texto ?? precio.precio_unitario);
    // Corregir escala si el precio está 1000× inflado (formato "388.820.760" en vez de "388.820,76")
    const pUnitRaw = corregirEscalaPrecio(pUnitRawBruto, precio.total_fila_texto, precio.cantidad_texto);
    // Si tiene_iva=false el precio viene con IVA incluido → dividir por 1.21
    const pUnit = tiene_iva ? pUnitRaw : Math.round(pUnitRaw / 1.21 * 100) / 100;
    const pConIva = Math.round(pUnit * 1.21 * 100) / 100;
    // Cantidad: derivación matemática (total÷precio) → Claude → fallback nota
    const cantPres = resolverCantidad(precio.cantidad_texto, precio.total_fila_texto, pUnitRaw, notaItem.cantidad);
    console.log(`[parsear] ID:${notaItem.id} cant_txt="${precio.cantidad_texto}" total_fila="${precio.total_fila_texto}" pUnitRaw=${pUnitRaw} cantPres=${cantPres} total=${Math.round(pUnit*cantPres*100)/100}`);

    // Ignorar filas de total/subtotal que Claude haya incluido por error
    if (esTotalOSubtotal(precio.observaciones) || esTotalOSubtotal(notaItem.descripcion)) continue;

    // Todos los ítems detectados van a mapeados (con badge de confianza para que el usuario revise los de baja confianza)
    if (pUnit > 0) {
      items_mapeados.push({
        nota_pedido_item_id: notaItem.id,
        descripcion_nota: notaItem.descripcion,
        descripcion_archivo: precio.observaciones || notaItem.descripcion,
        cantidad: cantPres,
        precio_unitario: Math.round(pUnit * 100) / 100,
        total: Math.round(pUnit * cantPres * 100) / 100,
        precio_con_iva: Math.round(pConIva * 100) / 100,
        total_con_iva: Math.round(pConIva * cantPres * 100) / 100,
        confianza: Math.round(confianzaScore * 100),
        observaciones: precio.observaciones || "",
      });
      itemsEncontradosIds.add(notaItem.id);
    }
  }

  return { tiene_iva, formato: tiene_iva ? 2 : 1, items_mapeados, items_no_mapeados };
}

/**
 * Parsea múltiples archivos que representan UN mismo presupuesto.
 * - Los Excel se procesan localmente uno por uno y se mergean.
 * - Las imágenes y PDFs se agrupan en UNA sola llamada a Claude
 *   para que vea el presupuesto completo (todas las páginas juntas).
 *
 * @param {Array<{buffer: Buffer, mimetype: string}>} archivos
 * @param {Array} notaItems
 * @returns {Promise<{tiene_iva, formato, items_mapeados, items_no_mapeados, error?}>}
 */
export async function parsearMultiplesArchivos(archivos, notaItems) {
  const excels = archivos.filter((a) => esExcel(a.mimetype));
  const noExcels = archivos.filter((a) => !esExcel(a.mimetype));

  const resultados = [];

  // Procesar Excel localmente (rápido, sin API)
  for (const a of excels) {
    resultados.push(parsearExcel(a.buffer, notaItems));
  }

  // Procesar imágenes/PDFs juntos en una sola llamada Claude
  if (noExcels.length > 0) {
    const resultado = await extraerPresupuestoClaudeMultiple(noExcels, notaItems);
    if (!resultado.ok) {
      resultados.push({ tiene_iva: false, formato: 1, items_mapeados: [], items_no_mapeados: [], error: resultado.razon });
    } else {
      const { tiene_iva, precios } = resultado;
      const UMBRAL = { alta: 1.0, media: 0.7, baja: 0.4 };
      const items_mapeados = [];
      const items_no_mapeados = [];

      for (const precio of precios) {
        const notaItem = notaItems.find((i) => i.id === precio.nota_pedido_item_id);
        if (!notaItem) continue;
        const score = UMBRAL[precio.confianza] ?? 0.4;
        // Claude devuelve precio_unitario_texto como string en formato argentino → parsear en backend
        const pUnitRawBruto = parsearNumeroArgentino(precio.precio_unitario_texto ?? precio.precio_unitario);
        // Corregir escala si el precio está 1000× inflado (formato "388.820.760" en vez de "388.820,76")
        const pUnitRaw = corregirEscalaPrecio(pUnitRawBruto, precio.total_fila_texto, precio.cantidad_texto);
        // Cantidad: derivación matemática (total÷precio) → Claude → fallback nota
        const cantPres = resolverCantidad(precio.cantidad_texto, precio.total_fila_texto, pUnitRaw, notaItem.cantidad);

        // PRECIO UNITARIO: el total de la fila suele estar completo (la columna de
        // precio unitario a veces es angosta y corta el número). Si el precio leído
        // difiere mucho de (total ÷ cantidad), confiar en el total que es más fiable.
        const totalFilaRaw = parsearNumeroArgentino(precio.total_fila_texto);
        let pUnitElegido = pUnitRaw;
        if (totalFilaRaw > 0 && cantPres > 0) {
          const pUnitDerivado = totalFilaRaw / cantPres;
          const divergencia = Math.abs(pUnitRaw - pUnitDerivado) / Math.max(pUnitDerivado, 1);
          if (divergencia > 0.05) {
            console.log(`  [precio] leído=${pUnitRaw} vs total/cant=${Math.round(pUnitDerivado*100)/100} (dif ${Math.round(divergencia*100)}%) → uso total/cant`);
            pUnitElegido = pUnitDerivado;
          }
        }

        // Si tiene_iva=false el precio viene con IVA incluido → dividir por 1.21
        const pUnit = tiene_iva ? pUnitElegido : Math.round(pUnitElegido / 1.21 * 100) / 100;
        const pConIva = Math.round(pUnit * 1.21 * 100) / 100;
        console.log(`[parsear] ID:${notaItem.id} "${notaItem.descripcion.substring(0,30)}" | cant_txt="${precio.cantidad_texto}" total_fila="${precio.total_fila_texto}" | pUnitRaw=${pUnitRaw} pUnit=${pUnit} cantPres=${cantPres} total=${Math.round(pUnit*cantPres*100)/100}`);

        // Todos los ítems detectados van a mapeados (badge de confianza en rojo para baja)
        if (pUnit > 0) {
          items_mapeados.push({
            nota_pedido_item_id: notaItem.id,
            descripcion_nota: notaItem.descripcion,
            descripcion_archivo: precio.observaciones || notaItem.descripcion,
            cantidad: cantPres,
            precio_unitario: Math.round(pUnit * 100) / 100,
            total: Math.round(pUnit * cantPres * 100) / 100,
            precio_con_iva: Math.round(pConIva * 100) / 100,
            total_con_iva: Math.round(pConIva * cantPres * 100) / 100,
            confianza: Math.round(score * 100),
            observaciones: precio.observaciones || "",
          });
        }
      }
      resultados.push({ tiene_iva, formato: tiene_iva ? 2 : 1, items_mapeados, items_no_mapeados });
    }
  }

  // Si todos fallaron, retornar el error
  const errores = resultados.filter((r) => r.error);
  if (errores.length === resultados.length) {
    return { tiene_iva: false, formato: 1, items_mapeados: [], items_no_mapeados: [], error: errores.map((e) => e.error).join(" | ") };
  }

  // Mergear: tiene_iva = true si alguno detectó IVA discriminado
  const tiene_iva = resultados.some((r) => !r.error && r.tiene_iva);

  // items_mapeados: si el mismo item aparece en varios resultados, conservar el de mayor confianza
  const mapeadosMap = new Map();
  for (const r of resultados.filter((r) => !r.error)) {
    for (const item of r.items_mapeados || []) {
      const existing = mapeadosMap.get(item.nota_pedido_item_id);
      if (!existing || item.confianza > existing.confianza) {
        mapeadosMap.set(item.nota_pedido_item_id, item);
      }
    }
  }

  return {
    tiene_iva,
    formato: tiene_iva ? 2 : 1,
    items_mapeados: Array.from(mapeadosMap.values()),
    items_no_mapeados: resultados.flatMap((r) => r.items_no_mapeados || []),
  };
}
