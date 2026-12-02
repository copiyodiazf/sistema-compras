// El cuadro comparativo de una nota de pedido en Excel: cada ítem con el precio
// unitario y el total de cada proveedor, el menor precio marcado y el total
// cotizado por proveedor. Antes se bajaba la tabla de la pantalla con extensión
// .xls (Excel avisaba que el archivo "no coincide con la extensión") y sin
// logo; ahora es un .xlsx con el encabezado de la empresa (utils/excelMarca.js).

import { marca } from "../config/empresa.js";
import { argb, DINERO, FILA_INICIO, nuevoLibro, hojaConMarca, cabeceraTabla, filaDato, filaTotal, descargarLibro } from "./excelMarca.js";

const VERDE = "FFDCFCE7", VERDE_TEXTO = "FF166534";

/**
 * @param {object} cuadro  lo de GET /cotizaciones/nota/:id/cuadro: { numero, proveedores, cuadro }
 * @param {Set<number>} adjudicados  los proveedores con algún rubro adjudicado
 *   (cada rubro se adjudica por separado: puede haber más de uno)
 */
export async function descargarCuadroComparativo(cuadro, adjudicados = new Set()) {
  const libro = await nuevoLibro();
  const provs = cuadro.proveedores || [];
  const items = cuadro.cuadro || [];
  const N = 3 + provs.length * 2;
  const hoja = hojaConMarca(libro, "Cuadro comparativo", {
    titulo: `Cuadro comparativo · Pedido ${cuadro.numero ?? ""}`,
    bajada: `${cuadro.subtitulo ? `${cuadro.subtitulo} · ` : ""}${provs.length} ${provs.length === 1 ? "proveedor" : "proveedores"} · ${items.length} ${items.length === 1 ? "ítem" : "ítems"}`,
    columnas: [24, 44, 14, ...provs.flatMap(() => [16, 18])],
    apaisada: true,
    filaFija: FILA_INICIO + 1,
  });

  // ── Arriba, el nombre de cada proveedor sobre sus dos columnas ──
  const grupo = hoja.getRow(FILA_INICIO);
  hoja.mergeCells(FILA_INICIO, 1, FILA_INICIO, 3);
  grupo.getCell(1).value = "Ítem";
  provs.forEach((p, k) => {
    const col = 4 + k * 2;
    hoja.mergeCells(FILA_INICIO, col, FILA_INICIO, col + 1);
    grupo.getCell(col).value = adjudicados.has(p.id) ? `${p.nombre}  ✓ ADJUDICADO` : p.nombre;
  });
  // Las celdas unidas no se vuelven a escribir: solo se pintan.
  for (let c = 1; c <= N; c++) {
    const x = grupo.getCell(c);
    x.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10.5 };
    x.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(marca.acento) } };
    x.alignment = { vertical: "middle", horizontal: c <= 3 ? "left" : "center", indent: c <= 3 ? 1 : 0, wrapText: true };
  }
  grupo.height = 24;
  cabeceraTabla(hoja.getRow(FILA_INICIO + 1), ["Rubro", "Material", "Cantidad", ...provs.flatMap(() => ["P. unitario", "Total"])],
    { derecha: [2, ...provs.flatMap((_, k) => [3 + k * 2, 4 + k * 2])] })
    .eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(marca.suave) } }; c.font = { bold: true, size: 10, color: { argb: argb(marca.acento) } }; });

  // ── Los ítems ──
  let f = FILA_INICIO + 2;
  const totales = provs.map(() => 0);
  items.forEach((it, j) => {
    const fila = hoja.getRow(f++);
    fila.getCell(1).value = it.rubro || "";
    fila.getCell(2).value = it.descripcion || "";
    // "100.000" viene de la base con tres decimales: son 100, no cien mil.
    const cant = Number(it.cantidad);
    fila.getCell(3).value = `${Number.isFinite(cant) && it.cantidad !== "" && it.cantidad !== null ? cant.toLocaleString("es-AR", { maximumFractionDigits: 3 }) : (it.cantidad ?? "")} ${it.unidad || ""}`.trim();
    filaDato(fila, N, { suave: j % 2 === 1 });
    fila.getCell(2).alignment = { vertical: "middle", wrapText: true };
    fila.getCell(3).alignment = { vertical: "middle", horizontal: "right" };
    provs.forEach((p, k) => {
      const precio = (it.precios || []).find((x) => x.proveedor_id === p.id);
      const cu = fila.getCell(4 + k * 2), ct = fila.getCell(5 + k * 2);
      if (precio?.precio_unitario === null || precio?.precio_unitario === undefined) {
        cu.value = "—"; ct.value = "—";
        for (const c of [cu, ct]) c.alignment = { horizontal: "center", vertical: "middle" };
        return;
      }
      cu.value = Number(precio.precio_unitario); ct.value = Number(precio.total || 0);
      totales[k] += Number(precio.total || 0);
      for (const c of [cu, ct]) { c.numFmt = DINERO; c.alignment = { horizontal: "right", vertical: "middle" }; }
      // El menor precio del ítem, en verde: se lee también en la nota de abajo.
      if (precio.es_minimo) for (const c of [cu, ct]) {
        c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: VERDE } };
        c.font = { bold: true, color: { argb: VERDE_TEXTO } };
      }
    });
  });

  // ── El total cotizado por proveedor ──
  const tot = hoja.getRow(f);
  hoja.mergeCells(f, 1, f, 3);
  tot.getCell(1).value = "Total de los renglones (sin IVA)";
  provs.forEach((_, k) => { const c = tot.getCell(5 + k * 2); c.value = Math.round(totales[k] * 100) / 100; c.numFmt = DINERO; });
  filaTotal(tot, N);
  provs.forEach((_, k) => { tot.getCell(5 + k * 2).alignment = { horizontal: "right" }; });

  // ── Lo de abajo de cada proveedor (total final, forma de pago...), si viene ──
  for (const p of cuadro.pie || []) {
    const fila = hoja.getRow(++f);
    hoja.mergeCells(f, 1, f, 3);
    fila.getCell(1).value = p.titulo;
    fila.getCell(1).font = { bold: true };
    provs.forEach((_, k) => {
      hoja.mergeCells(f, 4 + k * 2, f, 5 + k * 2);
      const c = fila.getCell(4 + k * 2);
      const v = p.valores?.[k];
      if (p.dinero) { c.value = v === null || v === undefined || v === "" ? "—" : Number(v); if (typeof c.value === "number") c.numFmt = DINERO; }
      else c.value = v || "—";
      c.alignment = { horizontal: p.dinero ? "right" : "center", vertical: "middle", wrapText: true };
    });
    filaDato(fila, N, { suave: true });
  }
  f += 2;
  hoja.getCell(f, 1).value = "En verde, el menor precio de cada ítem.";
  hoja.getCell(f, 1).font = { italic: true, size: 9, color: { argb: argb(marca.textoSuave) } };

  await descargarLibro(libro, `Cuadro comparativo - ${cuadro.numero ?? ""}.xlsx`);
}
