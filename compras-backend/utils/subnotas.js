// Las subnotas de una nota de pedido (models/Subnota.js): dividirla por rubro,
// elegir los proveedores de cada una y mostrarla en pantalla.
import { Op, QueryTypes } from "sequelize";
import { sequelize } from "../database.js";
import Subnota from "../models/Subnota.js";
import NotaPedidoItem from "../models/NotaPedidoItem.js";
import Cotizacion from "../models/Cotizacion.js";
import CotizacionItem from "../models/CotizacionItem.js";
import Proveedor from "../models/Proveedor.js";
import ProveedorRubro from "../models/ProveedorRubro.js";
import Rubro from "../models/Rubro.js";
import { hoyArgentina } from "./fechas.js";

// Cuántos proveedores se le proponen a cada subnota de entrada: 5 (José,
// 15/12/2026; antes 3). Es una propuesta: Compras saca o agrega (cualquier
// proveedor activo, los que quiera) en la vista previa, antes de autorizar.
export const PROVEEDORES_POR_SUBNOTA = 5;

/** El código de la subnota n de una nota: "NP-2026-0012" + 2 → "NP-2026-0012-2". */
export const codigoSubnota = (numeroNota, n) => `${numeroNota}-${n}`;

/**
 * Los proveedores que se le proponen a un rubro:
 *   1. los POR DEFECTO de ese rubro (Rubros → Proveedores por defecto), en su
 *      orden: Compras define quiénes son. Van todos, aunque sean más de `limite`;
 *   2. si son menos de `limite`, se completa con los demás activos del rubro:
 *      primero los que tienen teléfono (a los otros no les llega el WhatsApp),
 *      después los que más subnotas ganaron (los que ya trabajan con la empresa)
 *      y a igualdad, por nombre.
 */
export async function proveedoresPorDefecto(rubroId, { transaction, limite = PROVEEDORES_POR_SUBNOTA } = {}) {
  if (!rubroId) return [];
  const relaciones = await ProveedorRubro.findAll({
    where: { rubro_id: rubroId },
    include: [{ model: Proveedor, as: "proveedor", where: { activo: true } }],
    transaction,
  });
  const vivas = relaciones.filter((r) => r.proveedor);
  if (!vivas.length) return [];
  const elegidos = vivas.filter((r) => r.por_defecto)
    .sort((a, b) => (a.orden ?? 1e9) - (b.orden ?? 1e9) || String(a.proveedor.nombre).localeCompare(String(b.proveedor.nombre), "es"))
    .map((r) => r.proveedor);
  if (elegidos.length >= limite) return elegidos;
  const resto = vivas.filter((r) => !r.por_defecto).map((r) => r.proveedor);
  if (!resto.length) return elegidos;
  const filas = await sequelize.query(
    "SELECT proveedor_id, COUNT(*) AS n FROM cotizaciones WHERE estado = 'adjudicada' AND proveedor_id IN (:ids) GROUP BY proveedor_id",
    { replacements: { ids: resto.map((p) => p.id) }, type: QueryTypes.SELECT, transaction }
  );
  const ganadas = new Map(filas.map((f) => [Number(f.proveedor_id), Number(f.n)]));
  const conTelefono = (p) => (String(p.telefono || "").replace(/\D/g, "").length >= 8 ? 1 : 0);
  const completan = resto
    .sort((a, b) => conTelefono(b) - conTelefono(a)
      || (ganadas.get(b.id) || 0) - (ganadas.get(a.id) || 0)
      || String(a.nombre).localeCompare(String(b.nombre), "es"))
    .slice(0, limite - elegidos.length);
  return [...elegidos, ...completan];
}

/** Borra las subnotas de una nota que todavía no se mandó, y sus proveedores elegidos. */
export async function borrarSubnotas(notaId, { transaction } = {}) {
  const ids = (await Subnota.findAll({ where: { nota_pedido_id: notaId }, attributes: ["id"], transaction })).map((s) => s.id);
  if (ids.length) {
    const cots = (await Cotizacion.findAll({ where: { subnota_id: { [Op.in]: ids } }, attributes: ["id"], transaction })).map((c) => c.id);
    if (cots.length) {
      await CotizacionItem.destroy({ where: { cotizacion_id: { [Op.in]: cots } }, transaction });
      await Cotizacion.destroy({ where: { id: { [Op.in]: cots } }, transaction });
    }
    await Subnota.destroy({ where: { id: { [Op.in]: ids } }, transaction });
  }
  await NotaPedidoItem.update({ subnota_id: null }, { where: { nota_pedido_id: notaId }, transaction });
}

/**
 * Divide la nota en subnotas, una por rubro, en el orden en que el jefe de obra
 * cargó los renglones; a cada una le propone sus proveedores (cotizaciones
 * "por_enviar"). Lo que hubiera de antes se rehace: se llama al mandarla a
 * Compras, cuando todavía no salió nada.
 */
export async function dividirEnSubnotas(nota, { transaction } = {}) {
  await borrarSubnotas(nota.id, { transaction });
  const items = await NotaPedidoItem.findAll({
    where: { nota_pedido_id: nota.id }, include: [{ model: Rubro, as: "rubro" }], order: [["id", "ASC"]], transaction,
  });
  const porRubro = new Map();
  for (const it of items) {
    if (!porRubro.has(it.rubro_id)) porRubro.set(it.rubro_id, { rubro: it.rubro, items: [] });
    porRubro.get(it.rubro_id).items.push(it);
  }
  const creadas = [];
  let n = 0;
  for (const [rubroId, grupo] of porRubro) {
    n++;
    const sub = await Subnota.create({
      nota_pedido_id: nota.id, numero: n, codigo: codigoSubnota(nota.numero, n),
      nombre: grupo.rubro?.nombre || "Sin rubro", rubro_id: rubroId, estado: "preparacion",
    }, { transaction });
    await NotaPedidoItem.update({ subnota_id: sub.id }, { where: { id: { [Op.in]: grupo.items.map((i) => i.id) } }, transaction });
    for (const p of await proveedoresPorDefecto(rubroId, { transaction })) {
      await Cotizacion.create({
        nota_pedido_id: nota.id, subnota_id: sub.id, proveedor_id: p.id, fecha: hoyArgentina(), estado: "por_enviar",
      }, { transaction });
    }
    creadas.push(sub);
  }
  return creadas;
}

/**
 * Vuelve a numerar 1..n las subnotas de la nota (después de borrar una), con
 * sus códigos. Solo mientras la nota está en preparación: todavía no salió
 * ningún código impreso. De menor a mayor, así el número de destino siempre
 * está libre (el índice único no se queja).
 */
export async function renumerar(nota, { transaction } = {}) {
  const subs = await Subnota.findAll({ where: { nota_pedido_id: nota.id }, order: [["numero", "ASC"]], transaction });
  let n = 0;
  for (const s of subs) {
    n++;
    if (s.numero !== n || s.codigo !== codigoSubnota(nota.numero, n)) {
      await s.update({ numero: n, codigo: codigoSubnota(nota.numero, n) }, { transaction });
    }
  }
}

/** El próximo número libre de subnota en la nota. */
export async function proximoNumero(notaId, { transaction } = {}) {
  const max = await Subnota.max("numero", { where: { nota_pedido_id: notaId }, transaction });
  return (Number(max) || 0) + 1;
}
