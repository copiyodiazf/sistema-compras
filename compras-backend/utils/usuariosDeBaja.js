// Quién está dado de baja, en memoria.
//
// La sesión es un token que dura 8 horas y no se vuelve a consultar contra la
// base: si alguien se va de la empresa y se lo da de baja, con el sistema
// abierto podría seguir usándolo hasta que venza. Para cortarlo en el momento
// hay que mirar en cada pedido, y hacerlo con una consulta a la base por
// pedido sería caro; por eso se guarda la lista acá, se carga al arrancar y se
// actualiza al dar de baja o reactivar. Hay un solo servidor por empresa, así
// que la lista es siempre la verdadera.

import Usuario from "../models/Usuario.js";

const deBaja = new Set();

export async function cargarBajas() {
  deBaja.clear();
  const filas = await Usuario.findAll({ where: { activo: false }, attributes: ["id"], raw: true });
  for (const f of filas) deBaja.add(Number(f.id));
}

export function estaDeBaja(id) {
  return deBaja.has(Number(id));
}

export function marcarBaja(id, baja) {
  if (baja) deBaja.add(Number(id));
  else deBaja.delete(Number(id));
}
