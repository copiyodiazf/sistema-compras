// Validaciones de datos para el backend. La pantalla ya valida, pero la API
// también tiene que hacerlo: nadie debería poder cargar un monto negativo,
// una fecha inválida o un valor fuera de las opciones permitidas por API directa.

import { hoyArgentina } from "./fechas.js";

// Fecha con formato YYYY-MM-DD y que exista de verdad.
export function esFecha(v) {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + "T00:00:00");
  if (Number.isNaN(d.getTime())) return false;
  // Un 29 de febrero de un año que no es bisiesto —o un 31 de abril— no es
  // una fecha inválida para JavaScript: la corre sola al día siguiente. Así
  // pasaba la validación, llegaba a la base y recién ahí explotaba, con un
  // error 500 que no le decía nada a nadie. Si volvió distinta, no existe.
  const vuelta =
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return vuelta === v;
}

// Número finito. permitirCero=false exige > 0; true exige >= 0.
export function esMonto(v, { permitirCero = false } = {}) {
  const n = Number(v);
  if (!Number.isFinite(n)) return false;
  return permitirCero ? n >= 0 : n > 0;
}

// El valor está dentro de una lista de opciones permitidas.
export function enLista(v, lista) {
  return lista.includes(v);
}

// Fecha válida que no sea posterior a HOY (hora de Argentina).
// Para fechas de cosas que ya pasaron: un gasto no puede haberse hecho mañana,
// y un dedazo (2062 en vez de 2026) descuadra los reportes hasta que alguien lo
// encuentre a mano. Cargar hacia atrás sigue libre: las contadoras tienen que
// poder registrar meses anteriores.
//
// ⚠️ NO usar en el vencimiento de un cheque: ese es futuro por definición.
export function esFechaNoFutura(v) {
  return esFecha(v) && String(v) <= hoyArgentina();
}

// Texto obligatorio (no vacío, no solo espacios).
export function esTexto(v) {
  return typeof v === "string" && v.trim().length > 0;
}

// Porcentaje 0..100.
// CUIT con dígito verificador de ARCA. Se acepta con o sin guiones. Contar
// solo los 11 dígitos no alcanza: un número tipeado mal tiene 11 dígitos
// igual, y en un listado compartido entre dos empresas un CUIT falso queda
// para siempre.
export function esCuit(v) {
  const d = String(v || "").replace(/\D/g, "");
  if (d.length !== 11) return false;
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const suma = pesos.reduce((s, p, i) => s + p * Number(d[i]), 0);
  let dv = 11 - (suma % 11);
  if (dv === 11) dv = 0;
  if (dv === 10) dv = 9;
  return dv === Number(d[10]);
}

// El CUIT como se guarda: solo los dígitos. Así "20-12345678-6" y
// "20123456786" son el mismo y se encuentran.
export function normalizarCuit(v) {
  const d = String(v || "").replace(/\D/g, "");
  return d || null;
}

export function esPorcentaje(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 100;
}

// Deja SOLO los campos permitidos de un objeto que viene del cliente.
// Sin esto, un update con `req.body` entero deja que cualquiera mande campos
// que no debería tocar (deletedAt, creado_por_id, obra_id, id...).
// Uso:  const datos = soloCampos(req.body, ["fecha", "monto"]);
export function soloCampos(obj, permitidos) {
  const salida = {};
  if (!obj || typeof obj !== "object") return salida;
  for (const campo of permitidos) {
    if (obj[campo] !== undefined) salida[campo] = obj[campo];
  }
  return salida;
}

// Junta errores y responde 400 si hay alguno. Devuelve true si todo OK.
// Uso:  if (!validar(res, [ [cond, "mensaje"], ... ])) return;
export function validar(res, reglas) {
  const errores = [];
  for (const [ok, mensaje] of reglas) {
    if (!ok) errores.push(mensaje);
  }
  if (errores.length) {
    res.status(400).json({ message: errores[0], errores });
    return false;
  }
  return true;
}
