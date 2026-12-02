// El pedido de cotización que se le manda a cada proveedor de una subnota
// cuando Compras autoriza la nota (por WhatsApp, o a mano). Es un papel
// que sale de la empresa: lleva su logo, su razón social y sus colores
// (utils/marcaPapeles.js). Antes decía "MDF Obras Civiles" escrito a mano, así
// que la de Falube salía con el nombre de la otra empresa.

import PDFDocument from "pdfkit";
import { empresa, marca } from "../config/empresa.js";
import { encabezadoPdf, piesPdf } from "./marcaPapeles.js";

function fmtFecha(f) {
  if (!f) return "";
  const d = new Date(String(f).slice(0, 10) + "T00:00:00");
  if (isNaN(d)) return String(f);
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}
// "3200.000" (como lo devuelve la base) → "3.200"; lo que no es número, tal cual.
const fmtCantidad = (c) => {
  const n = Number(c);
  return c === null || c === undefined || c === "" || !Number.isFinite(n) ? String(c ?? "") : n.toLocaleString("es-AR", { maximumFractionDigits: 3 });
};

/**
 * Genera un PDF (Buffer) con el pedido de cotización de una subnota. Lleva el
 * código de la subnota (NP-2026-0012-2) bien a la vista: es lo que permite saber
 * a qué pedido contesta un proveedor que tiene varios abiertos.
 * @param nota     con su obra
 * @param subnota  { codigo, nombre }
 * @param items    los renglones de la subnota
 * @returns {Promise<Buffer>}
 */
export function generarPdfSolicitud(nota, subnota, items) {
  const codigo = subnota?.codigo || nota.numero || "";
  const rubroNombre = subnota?.nombre || "";
  return new Promise((resolve, reject) => {
    const M = marca, X0 = 36, ANCHO = 523, LIMITE = 770;
    const titulo = "Solicitud de cotización";
    const doc = new PDFDocument({ size: "A4", margins: { top: 36, bottom: 40, left: X0, right: X0 }, bufferPages: true,
      info: { Title: `${titulo} — Pedido ${codigo} — ${empresa.nombre}`, Author: empresa.razonSocial } });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    let y = encabezadoPdf(doc, { titulo, bajada: `Pedido ${codigo}  ·  ${rubroNombre}`, x: X0, ancho: ANCHO });

    // ── Los datos del pedido, en recuadros ──
    const datos = [
      { et: "PEDIDO", v: codigo || "—", w: 130 },
      { et: "OBRA", v: nota.obra?.nombre || "—", w: 180 },
      { et: "FECHA", v: fmtFecha(nota.fecha) || "—", w: 76 },
      { et: "DETALLE", v: rubroNombre || "—", w: ANCHO - 130 - 180 - 76 - 24 },
    ];
    const hD = 50;
    let xx = X0;
    for (const t of datos) {
      doc.roundedRect(xx, y, t.w, hD, 5).fillAndStroke(M.suave, M.borde);
      doc.rect(xx, y + 6, 2.5, hD - 12).fill(M.acento);
      doc.font("Helvetica-Bold").fontSize(7).fillColor(M.textoSuave).text(t.et, xx + 12, y + 9, { width: t.w - 20, characterSpacing: 0.6 });
      doc.font("Helvetica-Bold").fontSize(10).fillColor(M.acento).text(t.v, xx + 12, y + 22, { width: t.w - 20, height: 24, ellipsis: true });
      xx += t.w + 8;
    }
    y += hD + 18;

    doc.font("Helvetica").fontSize(10.5).fillColor(M.texto)
      .text("Estimado proveedor: le solicitamos cotización para los siguientes ítems. Por favor indique también " +
        "forma de pago, plazo de entrega, si incluye flete y si los precios incluyen IVA.", X0, y, { width: ANCHO });
    y += 30;
    doc.font("Helvetica-Bold").fontSize(10.5).fillColor(M.acento)
      .text(`Al contestar, mencione el código del pedido: ${codigo}`, X0, y, { width: ANCHO });
    y += 22;

    // ── Los ítems ──
    const COLS = [{ t: "#", w: 30 }, { t: "Material", w: 313 }, { t: "Cantidad", w: 90, der: true }, { t: "Unidad", w: 90 }];
    const XS = COLS.reduce((a, c, i) => [...a, i ? a[i - 1] + COLS[i - 1].w : X0], []);
    const celda = (t, i, yy, o = {}) => doc.text(String(t ?? ""), XS[i] + 7, yy, { width: COLS[i].w - 14, align: COLS[i].der ? "right" : "left", ...o });
    const cabecera = () => {
      doc.rect(X0, y, ANCHO, 20).fill(M.acento);
      doc.font("Helvetica-Bold").fontSize(8.5).fillColor("#FFFFFF");
      COLS.forEach((c, i) => celda(c.t, i, y + 6.5, { lineBreak: false }));
      y += 20;
    };
    cabecera();
    items.forEach((item, k) => {
      const desc = String(item.descripcion ?? "");
      const obs = item.observaciones ? String(item.observaciones) : "";
      doc.font("Helvetica").fontSize(9.5);
      const hDesc = doc.heightOfString(desc, { width: COLS[1].w - 14 });
      doc.font("Helvetica-Oblique").fontSize(8);
      const hObs = obs ? doc.heightOfString(obs, { width: COLS[1].w - 14 }) + 2 : 0;
      const alto = Math.max(22, hDesc + hObs + 12);
      if (y + alto > LIMITE) {
        doc.addPage();
        y = 36;
        doc.font("Helvetica-Bold").fontSize(9).fillColor(M.acento).text(`${titulo} · Pedido ${codigo} (continúa)`, X0, y, { width: ANCHO });
        y += 16;
        cabecera();
      }
      if (k % 2 === 0) doc.rect(X0, y, ANCHO, alto).fill(M.suave);
      doc.font("Helvetica").fontSize(8.5).fillColor(M.textoSuave); celda(k + 1, 0, y + 6);
      doc.font("Helvetica").fontSize(9.5).fillColor(M.texto); celda(desc, 1, y + 6);
      if (obs) { doc.font("Helvetica-Oblique").fontSize(8).fillColor(M.textoSuave); celda(obs, 1, y + 6 + hDesc + 2); }
      doc.font("Helvetica-Bold").fontSize(9.5).fillColor(M.texto); celda(fmtCantidad(item.cantidad), 2, y + 6, { lineBreak: false });
      doc.font("Helvetica").fontSize(9.5).fillColor(M.texto); celda(item.unidad, 3, y + 6, { lineBreak: false });
      y += alto;
      doc.moveTo(X0, y).lineTo(X0 + ANCHO, y).lineWidth(0.5).strokeColor(M.borde).stroke();
    });

    // ── El cierre ──
    if (y > LIMITE - 70) { doc.addPage(); y = 36; }
    y += 12;
    doc.font("Helvetica").fontSize(8.5).fillColor(M.textoSuave)
      .text(`${items.length} ${items.length === 1 ? "ítem" : "ítems"}`, X0, y, { width: ANCHO, align: "right" });
    y += 26;
    doc.font("Helvetica").fontSize(10.5).fillColor(M.texto).text("Quedamos a la espera de su cotización. Saludos cordiales,", X0, y, { width: ANCHO });
    y += 18;
    doc.font("Helvetica-Bold").fontSize(10.5).fillColor(M.acento).text(empresa.razonSocial, X0, y, { width: ANCHO });

    piesPdf(doc, `${empresa.razonSocial}  ·  ${titulo}  ·  Pedido ${codigo}`, { x: X0, ancho: ANCHO });
    doc.end();
  });
}
