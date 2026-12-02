// Un error que se le puede mostrar tal cual a la persona (con su código HTTP):
// "Esa subnota no tiene renglones". Los demás quedan en el registro y la
// pantalla ve un texto genérico (utils/mensajeDeError.js).
export class ErrorDePedido extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Contesta un error de una ruta: el de pedido tal cual, los demás genéricos. */
export function responderError(res, err, texto, { repetido } = {}) {
  if (err instanceof ErrorDePedido) return res.status(err.status).json({ message: err.message });
  if (err?.name === "SequelizeUniqueConstraintError" && repetido) return res.status(409).json({ message: repetido });
  console.error(texto, err);
  return res.status(500).json({ message: texto });
}
