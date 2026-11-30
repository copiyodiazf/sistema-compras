// Imprimir (o guardar en PDF) en hoja apaisada solo lo que la necesita.
//
// Un @page escrito en el CSS de una pantalla vale para todas: las pantallas
// comparten una sola hoja de estilos, y la última regla gana. El "A4 apaisado"
// de los cuadros comparativos venía último, así que el informe anual, las
// rendiciones y el flujo de caja (armado para una hoja vertical) también salían
// apaisados. Ahora la hoja apaisada se pone recién al imprimir y se saca al
// terminar.
export function imprimirApaisado() {
  const estilo = document.createElement("style");
  estilo.textContent = "@media print { @page { size: A4 landscape; margin: 12mm 10mm; } }";
  document.head.appendChild(estilo);
  const sacar = () => { estilo.remove(); window.removeEventListener("afterprint", sacar); };
  window.addEventListener("afterprint", sacar);
  window.print();
  // En los navegadores que no frenan en window.print(), afterprint la saca después.
}
