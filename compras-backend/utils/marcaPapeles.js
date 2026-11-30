// Lo que tiene todo papel que arma el servidor: el logo, la razón social, el
// título con el color de la empresa y el pie con el número de página. Lo usan
// los cheques (PDF, Excel y correo de los lunes) y la solicitud de cotización
// que se manda a los proveedores. José pidió que todo lo que se descarga lleve
// el logo y un diseño de empresa (23/10/2026): la solicitud salía con "MDF
// Obras Civiles" escrito a mano también en Falube, y sin logo.

import fs from "fs";
import { empresa, marca, rutaLogo } from "../config/empresa.js";

export const fechaCorta = (f) => {
  const [a, m, d] = String(f || "").slice(0, 10).split("-");
  return a && m && d ? `${d}/${m}/${a}` : "";
};

export const ahoraTexto = () => {
  const ahora = new Date(Date.now() - 3 * 3600e3); // hora de Argentina
  return `${fechaCorta(ahora.toISOString().slice(0, 10))} a las ${ahora.toISOString().slice(11, 16)}`;
};

let logoLeido;
export const leerLogo = () => {
  if (logoLeido === undefined) { try { logoLeido = fs.readFileSync(rutaLogo); } catch { logoLeido = null; } }
  return logoLeido;
};

// El ancho y el alto de un JPEG (para que el logo no se deforme en el Excel).
export function medidasJpeg(b) {
  let i = 2;
  while (b && i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const tipo = b[i + 1], largo = b.readUInt16BE(i + 2);
    if (tipo >= 0xc0 && tipo <= 0xc3) return { alto: b.readUInt16BE(i + 5), ancho: b.readUInt16BE(i + 7) };
    i += 2 + largo;
  }
  return null;
}

/**
 * El encabezado de un PDF (pdfkit) en A4: el logo a la izquierda y, a la
 * derecha, la razón social, el título, la bajada y cuándo se generó; debajo,
 * la franja con el color de la empresa. Devuelve dónde sigue el contenido.
 */
export function encabezadoPdf(doc, { titulo, bajada = "", x = 36, ancho = 523, y = 28 }) {
  const M = marca;
  const logo = leerLogo();
  if (logo) doc.image(logo, x, y, { fit: [120, 60], valign: "center" });
  const xt = x + 140, wt = ancho - 140;
  doc.font("Helvetica").fontSize(7.5).fillColor(M.textoSuave).text(empresa.razonSocial.toUpperCase(), xt, y + 3, { width: wt, align: "right", characterSpacing: 0.8 });
  doc.font("Helvetica-Bold").fontSize(18).fillColor(M.acento).text(titulo, xt, y + 15, { width: wt, align: "right" });
  if (bajada) doc.font("Helvetica").fontSize(10.5).fillColor(M.texto).text(bajada, xt, y + 38, { width: wt, align: "right" });
  doc.font("Helvetica").fontSize(7.5).fillColor(M.textoSuave).text(`Generado el ${ahoraTexto()}`, xt, y + 53, { width: wt, align: "right" });
  doc.rect(x, y + 68, ancho, 2.4).fill(M.acento);
  doc.rect(x, y + 72, ancho, 0.8).fill(M.detalle);
  return y + 84;
}

/**
 * El pie de cada hoja: una línea fina, a la izquierda de quién es el papel y a
 * la derecha "Página 1 de 3". Va al final, con todas las hojas ya armadas
 * (el documento tiene que crearse con `bufferPages: true`).
 */
export function piesPdf(doc, texto, { x = 36, ancho = 523 } = {}) {
  const M = marca;
  const rango = doc.bufferedPageRange();
  for (let i = rango.start; i < rango.start + rango.count; i++) {
    doc.switchToPage(i);
    const mb = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;  // escribir en el pie no tiene que abrir otra hoja
    doc.moveTo(x, 808).lineTo(x + ancho, 808).lineWidth(0.5).strokeColor(M.borde).stroke();
    doc.font("Helvetica").fontSize(7).fillColor(M.textoSuave)
      .text(texto, x, 813, { width: ancho - 80, lineBreak: false })
      .text(`Página ${i - rango.start + 1} de ${rango.count}`, x, 813, { width: ancho, align: "right", lineBreak: false });
    doc.page.margins.bottom = mb;
  }
}
