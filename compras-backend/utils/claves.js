// Comparar una clave que manda otro sistema (un token de webhook, el de
// certificaciones) sin que el tiempo de respuesta delate cuántas letras acertó.
// Con `!==` la comparación corta en la primera letra distinta. La misma idea
// que esLaHermana (utils/empresaHermana.js).
import crypto from "crypto";

export function mismaClave(dada, esperada) {
  const a = Buffer.from(String(dada ?? ""));
  const b = Buffer.from(String(esperada ?? ""));
  if (!b.length || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
