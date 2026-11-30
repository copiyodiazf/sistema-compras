// Quién es la empresa que corre esta instancia del Sistema de Compras.
//
// Igual que el Sistema de Costos: el mismo código sirve a MDF y a Falube, cada
// una con su base y su despliegue. Lo único que cambia es el nombre y la marca.
//
// ── Cómo se configura ────────────────────────────────────────────────────
//
//   EMPRESA_NOMBRE        "Falube S.R.L."         el nombre de todos los días
//   EMPRESA_NOMBRE_CORTO  "Falube"                el que va en los mensajes
//   EMPRESA_RAZON_SOCIAL  "FALUBE S.R.L."         el de los papeles impresos
//
// Si no se configuran, queda MDF: es la instancia que ya existe y no puede
// romperse porque falte una variable.

import { fileURLToPath } from "url";

const NOMBRE = process.env.EMPRESA_NOMBRE || "MDF Obras Civiles";
const CORTO = process.env.EMPRESA_NOMBRE_CORTO || "MDF";
const RAZON = process.env.EMPRESA_RAZON_SOCIAL || "MDF OBRAS CIVILES S.R.L.";

export const empresa = {
  nombre: NOMBRE,
  corto: CORTO,
  razonSocial: RAZON,
  // El título que se ve arriba de la pantalla y en los informes.
  sistema: `Sistema de Compras ${CORTO}`,
};

/** El nombre corto, para meter en un mensaje. */
export function nombreEmpresa() {
  return empresa.corto;
}

// ── La marca en los papeles que arma el servidor ─────────────────────────
// Los informes de cheques en PDF y Excel y el correo de los lunes llevan el
// logo y los colores de cada empresa, los mismos de la pantalla (render.yaml,
// VITE_COLOR_*): el índigo de MDF y el bronce del logo de Falube. Antes salían
// en blanco y negro, sin logo, y José los veía "secos".
const ES_FALUBE = /falube/i.test(`${CORTO} ${NOMBRE}`);
export const marca = ES_FALUBE
  ? { logo: "logo-falube.jpg", acento: "#735716", detalle: "#C9A227", suave: "#F7F1E3", borde: "#E4D9BE", texto: "#2A2418", textoSuave: "#6B6252" }
  : { logo: "logo-mdf.jpg", acento: "#2D2D7E", detalle: "#9CA3AF", suave: "#EEF0FA", borde: "#D7DAEE", texto: "#1F2937", textoSuave: "#64748B" };
/** El logo de la empresa, para meterlo en un PDF, un Excel o un correo.
 *  En `marca/` y no en `assets/`, que el .gitignore deja afuera a propósito
 *  (ahí se colaron una vez 80 MB de fotos): son dos archivos chicos que el
 *  servidor necesita, y Render despliega solo lo que está en el repositorio. */
export const rutaLogo = fileURLToPath(new URL(`../marca/${marca.logo}`, import.meta.url));

export default empresa;
