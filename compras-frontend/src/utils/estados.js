// Los nombres de los estados como los lee la gente de obra, y cómo se muestran
// la plata, las fechas y las cantidades. Lo usan todas las pantallas del
// circuito (circuito nuevo, 02/12/2026: sin Control de Gestión).

export const ESTADOS_NOTA = {
  borrador: { texto: "Borrador", clase: "badge-gray" },
  enviada: { texto: "En Compras", clase: "badge-yellow" },
  en_cotizacion: { texto: "En cotización", clase: "badge-blue" },
  cerrada: { texto: "Cerrada", clase: "badge-green" },
  rechazada: { texto: "Devuelta al jefe", clase: "badge-red" },
};
export const estadoNota = (e) => ESTADOS_NOTA[e] || { texto: e || "—", clase: "badge-gray" };

export const ESTADOS_COTIZACION = {
  por_enviar: { texto: "Por enviar", clase: "badge-gray" },
  pendiente: { texto: "Esperando respuesta", clase: "badge-yellow" },
  recibida: { texto: "Contestó", clase: "badge-blue" },
  recotizando: { texto: "Pidiendo mejora", clase: "badge-yellow" },
  adjudicada: { texto: "Adjudicada", clase: "badge-green" },
};
export const estadoCotizacion = (e) => ESTADOS_COTIZACION[e] || { texto: e || "—", clase: "badge-gray" };

export const ESTADOS_ENVIO = {
  sin_enviar: { texto: "Sin enviar", clase: "envio-gris", icono: "fa-clock" },
  enviado: { texto: "Enviado por WhatsApp", clase: "envio-ok", icono: "fa-check" },
  fallo: { texto: "No salió", clase: "envio-mal", icono: "fa-triangle-exclamation" },
  para_mandar_a_mano: { texto: "Para mandar a mano", clase: "envio-mano", icono: "fa-hand" },
  a_mano: { texto: "Mandado a mano", clase: "envio-ok", icono: "fa-check" },
};
export const estadoEnvio = (e) => ESTADOS_ENVIO[e] || { texto: e || "—", clase: "envio-gris", icono: "fa-circle" };

export const FLETES = { incluido: "Incluido", aparte: "Aparte", no_incluye: "No entrega / se retira", no_dice: "No dice" };
export const IVAS = { incluido: "Incluido en los precios", discriminado: "Discriminado (aparte)", no_dice: "No dice" };

/** $1.234,56; vacío → "—". */
export function plata(v) {
  if (v === null || v === undefined || v === "" || !Number.isFinite(Number(v))) return "—";
  return `$${Number(v).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "6.000" (como lo devuelve la base) → 6; "2.500" → 2,5. */
export function cantidad(c) {
  const n = Number(c);
  return c === null || c === undefined || c === "" || !Number.isFinite(n) ? (c ?? "—") : n.toLocaleString("es-AR", { maximumFractionDigits: 3 });
}

/** "2026-12-02" o una fecha con hora → 02/12/2026. */
export function fecha(f) {
  if (!f) return "—";
  const s = String(f);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + "T00:00:00") : new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Argentina/Buenos_Aires" });
}

/** Fecha y hora cortas: 02/12 14:30. */
export function fechaHora(f) {
  if (!f) return "—";
  const d = new Date(f);
  if (Number.isNaN(d.getTime())) return String(f);
  return d.toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Buenos_Aires" });
}

/** "Ronda 2: bajó de $X a $Y" (o "esperando respuesta"). */
export function textoRonda(cambio) {
  if (!cambio) return "";
  if (cambio.esperando) return `Ronda ${cambio.ronda}: esperando respuesta${cambio.antes !== null ? ` (antes ${plata(cambio.antes)})` : ""}`;
  if (cambio.antes === null || cambio.ahora === null) return `Ronda ${cambio.ronda}`;
  if (cambio.ahora < cambio.antes) return `Ronda ${cambio.ronda}: bajó de ${plata(cambio.antes)} a ${plata(cambio.ahora)}`;
  if (cambio.ahora > cambio.antes) return `Ronda ${cambio.ronda}: subió de ${plata(cambio.antes)} a ${plata(cambio.ahora)}`;
  return `Ronda ${cambio.ronda}: quedó igual (${plata(cambio.ahora)})`;
}

/** El mensaje de error del servidor, o uno genérico. */
export const mensajeDe = (err, porDefecto) => err?.response?.data?.message || err?.response?.data?.error || porDefecto;
