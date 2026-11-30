<template>
  <!-- El encabezado de todo papel que sale de una pantalla (PDF o impreso): el
       logo, la razón social, el título y la franja con el color de la empresa.
       Solo se ve al imprimir. José pidió que todo lo que se descarga lleve el
       logo y un diseño de empresa (23/10/2026); antes cada informe tenía su
       renglón en negro con la razón social, y sin logo. El pie de cada hoja
       (empresa y número de página) lo pone config/empresa.js para todos. -->
  <header class="ei" :style="estilo">
    <img :src="empresa.logo" :alt="empresa.nombre" class="ei-logo" />
    <div class="ei-texto">
      <div class="ei-razon">{{ empresa.razonSocial }}</div>
      <h1 class="ei-titulo">{{ titulo }}</h1>
      <div v-if="subtitulo" class="ei-sub">{{ subtitulo }}</div>
    </div>
    <div class="ei-meta">
      <slot />
      <div><span>Emitido</span> {{ emitido }}</div>
    </div>
  </header>
</template>

<script>
import { empresa, marca } from "../config/empresa.js";

export default {
  name: "EncabezadoImpreso",
  props: {
    titulo: { type: String, required: true },
    subtitulo: { type: String, default: "" },
  },
  computed: {
    empresa: () => empresa,
    estilo: () => ({ "--ei-acento": marca.acento, "--ei-detalle": marca.detalle, "--ei-texto": marca.texto, "--ei-suave": marca.textoSuave }),
    emitido() {
      const d = new Date(), dos = (n) => String(n).padStart(2, "0");
      return `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${d.getFullYear()} ${dos(d.getHours())}:${dos(d.getMinutes())}`;
    },
  },
};
</script>

<style scoped>
.ei { display: none; }

@media print {
  .ei {
    display: grid; grid-template-columns: auto 1fr auto; gap: 14px; align-items: center;
    position: relative; padding-bottom: 9px; margin-bottom: 16px;
    border-bottom: 3px solid var(--ei-acento);
    font-family: system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--ei-texto);
    break-inside: avoid; break-after: avoid;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  /* La segunda línea de la franja, fina y del color de detalle, como en los PDF del servidor. */
  .ei::after { content: ""; position: absolute; left: 0; right: 0; bottom: -6px; height: 1px; background: var(--ei-detalle); }
  .ei-logo { height: 52px; width: auto; max-width: 150px; object-fit: contain; }
  .ei-razon { font-size: 8pt; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--ei-suave); }
  .ei-titulo { font-size: 18pt; font-weight: 800; line-height: 1.1; margin: 1px 0 0; color: var(--ei-acento); }
  .ei-sub { font-size: 10.5pt; font-weight: 600; margin-top: 2px; }
  .ei-meta { font-size: 8pt; line-height: 1.6; text-align: right; }
  .ei-meta :deep(span) { color: var(--ei-suave); }
}
</style>
