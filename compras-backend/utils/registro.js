// Registro de errores en archivo.
//
// Hasta ahora todo salía por console.error: cuando la contadora avisa el lunes
// que "el viernes tiró un error", no hay con qué reconstruir qué pasó porque
// la consola ya se cerró. Ahora queda en logs/AAAA-MM-DD.log.
//
// Sin dependencias nuevas y a prueba de balas: un registro que rompe el
// servidor es peor que no tener registro, así que TODO acá está envuelto en
// try/catch y nunca lanza.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = process.env.LOG_DIR || path.join(__dirname, "..", "logs");
const DIAS = Number(process.env.LOG_KEEP || 30);

let listo = false;
function asegurarCarpeta() {
  if (listo) return true;
  try {
    if (!fs.existsSync(DIR)) fs.mkdirSync(DIR, { recursive: true });
    listo = true;
    return true;
  } catch {
    return false;   // sin carpeta se sigue viviendo: queda solo la consola
  }
}

const dosDigitos = (n) => String(n).padStart(2, "0");

function ahora() {
  // Hora de Argentina: si el log dice otra hora que el reloj de la oficina,
  // no sirve para cruzarlo con "esto pasó a las 3 de la tarde".
  const d = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Argentina/Buenos_Aires" }));
  return {
    dia: `${d.getFullYear()}-${dosDigitos(d.getMonth() + 1)}-${dosDigitos(d.getDate())}`,
    hora: `${dosDigitos(d.getHours())}:${dosDigitos(d.getMinutes())}:${dosDigitos(d.getSeconds())}`,
  };
}

// Borra los archivos más viejos que LOG_KEEP días.
function rotar() {
  try {
    const corte = Date.now() - DIAS * 86400000;
    for (const f of fs.readdirSync(DIR)) {
      if (!/^\d{4}-\d{2}-\d{2}\.log$/.test(f)) continue;
      const ruta = path.join(DIR, f);
      if (fs.statSync(ruta).mtimeMs < corte) fs.unlinkSync(ruta);
    }
  } catch { /* la rotación nunca puede tumbar nada */ }
}

let ultimoDiaRotado = null;

function escribir(nivel, mensaje, detalle) {
  const { dia, hora } = ahora();
  let linea = `${hora} [${nivel}] ${mensaje}`;
  if (detalle) {
    const texto = typeof detalle === "string" ? detalle : JSON.stringify(detalle);
    linea += ` | ${texto}`;
  }

  if (asegurarCarpeta()) {
    try {
      if (ultimoDiaRotado !== dia) { rotar(); ultimoDiaRotado = dia; }
      fs.appendFileSync(path.join(DIR, `${dia}.log`), linea + "\n", "utf8");
    } catch { /* si no se puede escribir, al menos queda en consola */ }
  }
  return linea;
}

// Un error de verdad: algo que alguien tiene que mirar.
export function error(mensaje, err) {
  const detalle = err instanceof Error
    ? { mensaje: err.message, stack: (err.stack || "").split("\n").slice(0, 6).join(" ⏎ ") }
    : err;
  console.error("⛔", escribir("ERROR", mensaje, detalle));
}

// Algo raro que no rompió nada, pero conviene tener anotado.
export function aviso(mensaje, detalle) {
  console.warn("⚠️ ", escribir("AVISO", mensaje, detalle));
}

// Hechos que sirven para reconstruir qué pasó (arranques, backups, cierres).
export function info(mensaje, detalle) {
  console.log("ℹ️ ", escribir("INFO", mensaje, detalle));
}

// Middleware de Express: registra el error con el contexto de la petición.
// Sin saber QUÉ pidieron y QUIÉN, un stack trace suelto no alcanza.
export function registrarErrorHttp(err, req) {
  error(`${req.method} ${req.originalUrl}`, {
    mensaje: err.message,
    usuario: req.user ? `${req.user.id} (${req.user.rol})` : "sin autenticar",
    stack: (err.stack || "").split("\n").slice(1, 4).join(" ⏎ "),
  });
}

// Los errores que nadie atrapó son los que más importa registrar: son los que
// tumban el proceso y no dejan rastro.
export function atraparNoAtrapados() {
  process.on("unhandledRejection", (razon) => {
    error("Promesa rechazada sin atrapar", razon instanceof Error ? razon : { razon: String(razon) });
  });
  process.on("uncaughtException", (err) => {
    error("Excepción sin atrapar — el proceso se va a caer", err);
    // Se le da un respiro al disco para que termine de escribir antes de morir.
    setTimeout(() => process.exit(1), 300);
  });
}

export default { error, aviso, info, registrarErrorHttp, atraparNoAtrapados };
