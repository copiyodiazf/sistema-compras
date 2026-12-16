// Los teléfonos de WhatsApp de cada proveedor (models/ProveedorContacto.js;
// José, 15/12/2026). Un negocio tiene varias personas que cotizan: el pedido
// sale al teléfono PRINCIPAL y la respuesta se reconoce venga de cualquiera.
//
// - Cada teléfono tiene que poder ser un WhatsApp (normalizarTelefono) y se
//   guarda como se escribió, igual que antes el teléfono del proveedor.
// - Un mismo teléfono no puede estar en dos proveedores activos: al contestar
//   no se sabría de quién es la respuesta.
// - `proveedores.telefono` guarda el del principal. Lo usan el envío, el link
//   para mandar a mano y el orden de los propuestos, que no cambiaron.
import { Op } from "sequelize";
import Proveedor from "../models/Proveedor.js";
import ProveedorContacto from "../models/ProveedorContacto.js";
import { normalizarTelefono, diezDigitos } from "./whatsappMeta.js";

/**
 * Con qué se compara un teléfono: el número de WhatsApp (549 + 10 dígitos),
 * así "0385 15 688-6705", "+54 9 385 688-6705" y "3856886705" son el mismo.
 * Los últimos 10 dígitos a secas no alcanzan con el 0 y el 15.
 */
export const claveTelefono = (t) => normalizarTelefono(t) || diezDigitos(t);

export class ContactosError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/**
 * La lista que mandó la pantalla, revisada: [{ nombre, telefono, principal }].
 * Los renglones sin teléfono se ignoran. Si ninguno es principal, lo es el
 * primero; si vienen varios marcados, el primero de ellos.
 */
export function revisarContactos(lista) {
  const filas = (Array.isArray(lista) ? lista : [])
    .map((c) => ({ nombre: String(c?.nombre || "").trim() || null, telefono: String(c?.telefono || "").trim(), principal: !!c?.principal }))
    .filter((c) => c.telefono);
  const vistos = new Set();
  for (const c of filas) {
    if (!normalizarTelefono(c.telefono)) {
      throw new ContactosError(400, `El teléfono ${c.telefono} no parece un número de WhatsApp: escribilo con la característica (ej: 385 412-3456).`);
    }
    const clave = claveTelefono(c.telefono);
    if (vistos.has(clave)) throw new ContactosError(400, `El teléfono ${c.telefono} está dos veces.`);
    vistos.add(clave);
  }
  const elegido = filas.findIndex((c) => c.principal);
  return filas.map((c, i) => ({ ...c, principal: i === (elegido >= 0 ? elegido : 0) }));
}

/** Un teléfono de la lista que ya es de otro proveedor activo, o null. */
async function telefonoDeOtro(proveedorId, filas, transaction) {
  if (!filas.length) return null;
  const claves = new Set(filas.map((c) => claveTelefono(c.telefono)));
  const contactos = await ProveedorContacto.findAll({
    where: { proveedor_id: { [Op.ne]: proveedorId ?? 0 } },
    include: [{ model: Proveedor, as: "proveedor", where: { activo: true }, attributes: ["id", "nombre"] }],
    transaction,
  });
  const choca = contactos.find((c) => claves.has(claveTelefono(c.telefono)));
  if (choca) return { telefono: choca.telefono, nombre: choca.proveedor.nombre };
  // Los que se cargaron antes de los contactos tienen el teléfono solo en el proveedor.
  const viejos = await Proveedor.findAll({ where: { activo: true, id: { [Op.ne]: proveedorId ?? 0 }, telefono: { [Op.ne]: null } }, attributes: ["id", "nombre", "telefono"], transaction });
  const otro = viejos.find((p) => claves.has(claveTelefono(p.telefono)));
  return otro ? { telefono: otro.telefono, nombre: otro.nombre } : null;
}

/** Revisa que ningún teléfono sea de otro proveedor (antes de crear el proveedor). */
export async function verificarContactosLibres(proveedorId, filas, { transaction } = {}) {
  const otro = await telefonoDeOtro(proveedorId, filas, transaction);
  if (otro) throw new ContactosError(409, `El teléfono ${otro.telefono} ya es de ${otro.nombre}: un mismo WhatsApp no puede ser de dos proveedores.`);
}

/**
 * Deja los teléfonos del proveedor como dice la lista (reemplaza los que
 * tenía) y el del principal en `proveedores.telefono`.
 */
export async function guardarContactos(proveedor, filas, { transaction } = {}) {
  await verificarContactosLibres(proveedor.id, filas, { transaction });
  await ProveedorContacto.destroy({ where: { proveedor_id: proveedor.id }, transaction });
  for (const c of filas) await ProveedorContacto.create({ proveedor_id: proveedor.id, ...c }, { transaction });
  const principal = filas.find((c) => c.principal);
  const telefono = principal ? principal.telefono : null;
  if ((proveedor.telefono || null) !== telefono) await proveedor.update({ telefono }, { transaction });
}

/** Los teléfonos que tiene hoy, en el formato de revisarContactos. */
export async function contactosDe(proveedor, { transaction } = {}) {
  const cs = await ProveedorContacto.findAll({ where: { proveedor_id: proveedor.id }, order: [["principal", "DESC"], ["id", "ASC"]], transaction });
  if (cs.length) return cs.map((c) => ({ nombre: c.nombre, telefono: c.telefono, principal: !!c.principal }));
  // Cargado antes de los contactos: su teléfono es el principal.
  return proveedor.telefono ? [{ nombre: null, telefono: proveedor.telefono, principal: true }] : [];
}

/** Responde con el error de contactos, si es uno. */
export function responderSiContactos(res, e) {
  if (!(e instanceof ContactosError)) return false;
  res.status(e.status).json({ message: e.message });
  return true;
}
