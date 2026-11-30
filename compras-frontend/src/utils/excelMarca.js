// Lo que tiene todo Excel que se baja de la pantalla: el logo, la razón social,
// el título con el color de la empresa, la franja y el pie con el número de
// página al imprimirlo. Es el mismo encabezado que los Excel de cheques que
// arma el servidor (backend utils/chequesAVencer.js), así un papel y el otro se
// ven de la misma empresa. José pidió que todo lo que se descarga lleve el
// logo y un diseño de empresa (23/10/2026): estos salían con un título suelto
// en A1, en el azul de MDF también en Falube.
//
// ExcelJS pesa: se carga recién cuando alguien pide un Excel.

import { empresa, marca } from "../config/empresa.js";

export const argb = (hex) => `FF${String(hex).replace("#", "").toUpperCase()}`;
export const DINERO = '"$" #,##0.00;-"$" #,##0.00';
/** La primera fila libre debajo del encabezado. */
export const FILA_INICIO = 7;

const fino = () => ({ style: "thin", color: { argb: argb(marca.borde) } });
// En el pie de página de Excel el & es un código: uno de verdad va doble.
const paraPie = (t) => String(t || "").replace(/&/g, "&&");

// El logo de la empresa (el mismo de la pantalla, en public/), una sola vez.
let logo;
async function leerLogo() {
  if (logo !== undefined) return logo;
  try {
    const r = await fetch(empresa.logo);
    if (!r.ok) throw new Error(String(r.status));
    const blob = await r.blob();
    const base64 = await new Promise((ok, mal) => {
      const lector = new FileReader();
      lector.onload = () => ok(lector.result);
      lector.onerror = mal;
      lector.readAsDataURL(blob);
    });
    const { width, height } = await createImageBitmap(blob);
    logo = { base64, extension: /png/i.test(blob.type) ? "png" : "jpeg", ancho: width, alto: height };
  } catch {
    // Sin logo el Excel sale igual, con el resto de la marca.
    logo = null;
  }
  return logo;
}

/** Un libro vacío, de la empresa. */
export async function nuevoLibro() {
  const ExcelJS = (await import("exceljs")).default;
  const libro = new ExcelJS.Workbook();
  libro.creator = empresa.razonSocial;
  libro.company = empresa.razonSocial;
  libro.created = new Date();
  await leerLogo();
  return libro;
}

const ahoraTexto = () => {
  const d = new Date(), dos = (n) => String(n).padStart(2, "0");
  return `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${d.getFullYear()} a las ${dos(d.getHours())}:${dos(d.getMinutes())}`;
};

/**
 * Una hoja con el encabezado de la empresa: el logo a la izquierda y, a la
 * derecha, la razón social, el título, la bajada y cuándo se generó; debajo,
 * la franja del color de la empresa. El contenido arranca en FILA_INICIO.
 * `filaFija`: la fila de títulos de la tabla, que queda fija al bajar y se
 * repite en cada hoja impresa.
 */
export function hojaConMarca(libro, nombre, { titulo, bajada = "", columnas, apaisada = false, filaFija = null }) {
  const hoja = libro.addWorksheet(nombre, {
    views: [{ showGridLines: false, ...(filaFija ? { state: "frozen", ySplit: filaFija } : {}) }],
    pageSetup: {
      paperSize: 9, orientation: apaisada ? "landscape" : "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.2, footer: 0.3 },
      ...(filaFija ? { printTitlesRow: `${filaFija}:${filaFija}` } : {}),
    },
    headerFooter: { oddFooter: `&L&8${paraPie(empresa.razonSocial)} · ${paraPie(titulo)}&R&8Página &P de &N` },
  });
  hoja.columns = columnas.map((width) => ({ width }));
  const n = columnas.length;

  if (logo) {
    const alto = 60;
    hoja.addImage(libro.addImage({ base64: logo.base64, extension: logo.extension }),
      { tl: { col: 0.15, row: 0.25 }, ext: { width: Math.round(alto * logo.ancho / logo.alto), height: alto } });
  }
  // Los textos van alineados a la derecha sobre todo el ancho de la hoja: el
  // logo queda a la izquierda y no se pisan. Unidos desde la segunda o la
  // tercera columna, en las hojas de pocas columnas la bajada se cortaba.
  const desde = 1;
  const textos = [
    [empresa.razonSocial.toUpperCase(), { size: 9, color: { argb: argb(marca.textoSuave) } }, 16],
    [titulo, { size: 17, bold: true, color: { argb: argb(marca.acento) } }, 26],
    [bajada, { size: 11, color: { argb: argb(marca.texto) } }, 18],
    [`Generado el ${ahoraTexto()}`, { size: 8.5, italic: true, color: { argb: argb(marca.textoSuave) } }, 15],
  ];
  textos.forEach(([valor, font, alto], k) => {
    const fila = k + 1;
    if (n > desde) hoja.mergeCells(fila, desde, fila, n);
    const c = hoja.getCell(fila, desde);
    c.value = valor;
    c.font = font;
    c.alignment = { horizontal: "right", vertical: "middle" };
    hoja.getRow(fila).height = alto;
  });
  for (let c = 1; c <= n; c++) hoja.getCell(5, c).border = { bottom: { style: "medium", color: { argb: argb(marca.acento) } } };
  hoja.getRow(5).height = 6;
  return hoja;
}

/** La fila de títulos de una tabla: fondo del color de la empresa, letra blanca. */
export function cabeceraTabla(fila, textos, { derecha = [] } = {}) {
  textos.forEach((t, i) => {
    const c = fila.getCell(i + 1);
    c.value = t;
    c.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(marca.acento) } };
    c.alignment = { vertical: "middle", horizontal: derecha.includes(i) ? "right" : "left", indent: 1, wrapText: true };
  });
  fila.height = 22;
  return fila;
}

/** El título de una sección dentro de la hoja. Devuelve la fila siguiente. */
export function seccion(hoja, fila, texto, columnas) {
  const c = hoja.getCell(fila, 1);
  c.value = texto;
  c.font = { bold: true, size: 11.5, color: { argb: argb(marca.acento) } };
  for (let k = 1; k <= columnas; k++) hoja.getCell(fila, k).border = { bottom: { style: "thin", color: { argb: argb(marca.detalle) } } };
  hoja.getRow(fila).height = 20;
  return fila + 1;
}

/** Un renglón de una tabla: la línea fina de abajo y, si va, el fondo suave. */
export function filaDato(fila, columnas, { suave = false, negrita = false } = {}) {
  for (let k = 1; k <= columnas; k++) {
    const c = fila.getCell(k);
    c.border = { bottom: fino() };
    if (suave) c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(marca.suave) } };
    if (negrita) c.font = { ...(c.font || {}), bold: true, color: { argb: argb(marca.texto) } };
    c.alignment = { vertical: "middle", ...(c.alignment || {}) };
  }
  return fila;
}

/** El renglón del total: en el color de la empresa, con una raya arriba. */
export function filaTotal(fila, columnas) {
  for (let k = 1; k <= columnas; k++) {
    const c = fila.getCell(k);
    c.font = { bold: true, size: 11, color: { argb: argb(marca.acento) } };
    c.border = { top: { style: "medium", color: { argb: argb(marca.acento) } } };
  }
  fila.height = 20;
  return fila;
}

/** Arma el archivo y lo baja. */
export async function descargarLibro(libro, nombre) {
  const buffer = await libro.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
