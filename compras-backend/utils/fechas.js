// Utilidades de fecha ancladas a la zona horaria de Argentina, para que "hoy"
// y "esta semana" no dependan de la zona horaria del servidor (en Render es UTC).
const TZ = "America/Argentina/Buenos_Aires";

// "YYYY-MM-DD" del día de hoy en Argentina.
export function hoyArgentina() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
}

// Date a medianoche del día de hoy en Argentina (para aritmética de días).
export function hoyArgentinaDate() {
  return new Date(hoyArgentina() + "T00:00:00");
}

// "YYYY-MM-DD" a partir de los componentes locales de un Date (sin pasar por UTC).
export function aISODate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
