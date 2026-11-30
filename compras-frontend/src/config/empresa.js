// Quién es la empresa que ve esta pantalla del Sistema de Compras.
//
// Igual que el Sistema de Costos: el mismo código sirve a MDF y a Falube, dos
// despliegues, cada uno con su base, su nombre y su marca. Lo único que cambia
// entre uno y otro son estas variables (las mismas que en Costos).
//
// ── Por qué en tiempo de compilación y no por API ────────────────────────
//
// El nombre y el logo se resuelven al compilar (variables VITE_), no
// preguntándole al servidor. Así la pantalla abre ya con la marca correcta:
// si dependiera de una llamada, se vería el nombre de la otra empresa
// durante medio segundo, o el nombre equivocado si el backend está caído.
//
// ── Cómo se configura ────────────────────────────────────────────────────
//
//   VITE_EMPRESA_NOMBRE        "Falube S.R.L."
//   VITE_EMPRESA_NOMBRE_CORTO  "Falube"
//   VITE_EMPRESA_RAZON_SOCIAL  "FALUBE S.R.L."
//   VITE_EMPRESA_LOGO          "/logo-falube.jpg"   (archivo en public/)
//   VITE_COLOR_ACENTO          "#1F6B4A"            (opcional)
//   VITE_COLOR_FONDO           "#E9F3EE"            (opcional)
//   VITE_COLOR_SUPERFICIE      "#FFFDF7"            (opcional) tarjetas
//   VITE_COLOR_SUPERFICIE_2    "#E8DFC8"            (opcional) bordes y franjas
//   VITE_COLOR_TEXTO           "#2A2418"            (opcional)
//   VITE_COLOR_TEXTO_SUAVE     "#6B6252"            (opcional) etiquetas
//
// Los seis son independientes: se puede cambiar solo el acento y el resto
// queda como está.
//
// Sin configurar queda MDF: es la instancia que ya existe y no puede romperse
// porque falte una variable.

const env = import.meta.env;

const CORTO = env.VITE_EMPRESA_NOMBRE_CORTO || "MDF";

export const empresa = {
  nombre: env.VITE_EMPRESA_NOMBRE || "MDF Obras Civiles",
  corto: CORTO,
  razonSocial: env.VITE_EMPRESA_RAZON_SOCIAL || "MDF OBRAS CIVILES S.R.L.",
  logo: env.VITE_EMPRESA_LOGO || "/logo-mdf.jpg",
  sistema: `SISTEMA DE COMPRAS ${CORTO.toUpperCase()}`,
};

// ── La marca en los papeles: PDF impresos y Excel ────────────────────────
// La misma paleta que usa el servidor para la solicitud de cotización (backend
// config/empresa.js → marca), así un Excel que arma la pantalla y un PDF que arma
// el servidor se ven de la misma empresa. El acento sigue al de la pantalla
// cuando está configurado (VITE_COLOR_ACENTO).
const ES_FALUBE = /falube/i.test(`${CORTO} ${empresa.nombre}`);
const PALETA = ES_FALUBE
  ? { acento: "#735716", detalle: "#C9A227", suave: "#F7F1E3", borde: "#E4D9BE", texto: "#2A2418", textoSuave: "#6B6252" }
  : { acento: "#2D2D7E", detalle: "#9CA3AF", suave: "#EEF0FA", borde: "#D7DAEE", texto: "#1F2937", textoSuave: "#64748B" };
export const marca = { ...PALETA, acento: conNumeral(env.VITE_COLOR_ACENTO) || PALETA.acento };

/**
 * Pinta la marca de la empresa.
 *
 * Los colores se pisan sobre :root. Los semáforos —verde, rojo, amarillo— NO
 * se tocan por empresa: significan lo mismo en las dos, y cambiarlos sería
 * cambiar el idioma de la pantalla, no su marca.
 *
 * Cada valor que se declara acá tiene que llegar a la pantalla por una
 * variable. Un color de marca escrito a mano en el CSS de una vista se queda
 * con el de MDF para siempre, sin avisar.
 */
export function aplicarMarca() {
  const raiz = document.documentElement;
  const poner = (prop, valor) => valor && raiz.style.setProperty(prop, valor);

  // Se acepta con o sin almohadilla: en un archivo .env, el # arranca un
  // comentario y "VITE_COLOR_ACENTO=#1F6B4A" deja la variable VACÍA, sin
  // avisar. Tolerar "1F6B4A" evita que la marca se pierda en silencio por
  // una comilla que faltó.
  const acento = conNumeral(env.VITE_COLOR_ACENTO);

  if (acento) {
    poner("--color-accent", acento);
    poner("--color-indigo", acento);
    // Sombras y bordes translúcidos: con el hex no se puede poner alfa, así
    // que el acento viaja también como tres números sueltos.
    poner("--accent-rgb", aRgb(acento));
    poner("--color-accent-dim", conAlfa(acento, 0.14));
    poner("--shadow-card", `0 4px 16px ${conAlfa(acento, 0.1)}`);
  }
  poner("--color-bg", conNumeral(env.VITE_COLOR_FONDO));
  poner("--color-surface", conNumeral(env.VITE_COLOR_SUPERFICIE));
  poner("--color-surface-2", conNumeral(env.VITE_COLOR_SUPERFICIE_2));
  poner("--color-text", conNumeral(env.VITE_COLOR_TEXTO));
  poner("--color-text-muted", conNumeral(env.VITE_COLOR_TEXTO_SUAVE));

  document.title = empresa.sistema;

  // El favicon tambien: index.html no puede resolverlo, porque si la variable
  // faltara Vite dejaria el literal %VITE_...% y el icono quedaria roto.
  const icono = document.querySelector("link[rel=icon]");
  if (icono) icono.href = empresa.logo;

  ponerPieDeImpresion();
}

// El pie de cada hoja que se imprime o se guarda en PDF desde el navegador: de
// quién es el papel y "Página 1 de 3". Un @page vale para toda la aplicación
// (todas las pantallas comparten la hoja de estilos), así que va una sola vez
// acá, con el nombre de la empresa, y no repetido en cada pantalla.
function ponerPieDeImpresion() {
  const texto = `${empresa.razonSocial} · Sistema de Compras ${empresa.corto}`.replace(/["\\]/g, "");
  const letra = `font-family: system-ui, "Segoe UI", sans-serif; font-size: 7.5pt; color: ${marca.textoSuave};`;
  let estilo = document.getElementById("pie-de-impresion");
  if (!estilo) {
    estilo = document.createElement("style");
    estilo.id = "pie-de-impresion";
    document.head.appendChild(estilo);
  }
  estilo.textContent = `@media print { @page {
    @bottom-left { content: "${texto}"; ${letra} }
    @bottom-right { content: "Página " counter(page) " de " counter(pages); ${letra} }
  } }`;
}

function conNumeral(v) {
  const t = String(v || "").trim();
  if (!t) return null;
  return t.startsWith("#") ? t : "#" + t;
}

// "#2D2D7E" → "45, 45, 126". Null si el formato no se entiende: así la
// variable no se pisa y queda la de :root, que sí es válida.
function aRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

// "#2D2D7E" + 0.14 → "rgba(45, 45, 126, 0.14)". Si el color viene en un
// formato que no se entiende, se devuelve tal cual: es preferible un color
// sin transparencia a una pantalla sin estilos.
function conAlfa(hex, alfa) {
  const rgb = aRgb(hex);
  return rgb ? `rgba(${rgb}, ${alfa})` : hex;
}

export default empresa;
