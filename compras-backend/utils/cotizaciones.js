// Lo común de cargar, corregir y leer una cotización (circuito nuevo,
// 02/12/2026): los precios, las condiciones, la lectura con IA, el historial de
// rondas y quién queda adjudicado.
import { Op } from "sequelize";
import Cotizacion from "../models/Cotizacion.js";
import CotizacionItem from "../models/CotizacionItem.js";
import NotaPedido from "../models/NotaPedido.js";
import Subnota from "../models/Subnota.js";
import { ErrorDePedido } from "./errores.js";
import { totalesDe } from "./cuadros.js";

const vacio = (v) => v === undefined || v === null || v === "";
const numeroONull = (v) => (vacio(v) || !Number.isFinite(Number(v)) ? null : Number(v));
const redondear = (n) => (n === null ? null : Math.round(n * 100) / 100);

export const FLETES = ["incluido", "aparte", "no_incluye", "no_dice"];
export const CONDICIONES_IVA = ["incluido", "discriminado", "no_dice"];

// Las condiciones que Compras puede corregir (y que lee la IA).
export const IMPORTES = ["total_lista", "descuento_monto", "total_final", "flete_monto"];
export const TEXTOS = ["forma_pago", "plazo_entrega", "validez"];

const juntarObservaciones = (antes, nueva) => {
  const n = String(nueva || "").trim();
  if (!n) return antes || null;
  if (!antes) return n;
  return antes.includes(n) ? antes : `${antes}\n${n}`;
};
export { juntarObservaciones };

/**
 * Guarda precios de una cotización. Cada uno reemplaza al que había para ese
 * renglón; los demás quedan (con `reemplazar`, quedan solo estos). Cada precio
 * tiene que ser de un renglón de la subnota de la cotización.
 * @param items [{ nota_pedido_item_id, precio_unitario (sin IVA), total?, cantidad?, precio_con_iva?, total_con_iva?, observaciones? }]
 * @returns cuántos guardó
 */
export async function guardarPrecios(cot, items, { reemplazar = false, renglones, transaction }) {
  const validos = new Map((renglones || []).map((r) => [Number(r.id), r]));
  const conPrecio = (items || []).filter((i) => i && i.nota_pedido_item_id && !vacio(i.precio_unitario));
  if (conPrecio.some((i) => !validos.has(Number(i.nota_pedido_item_id)))) {
    throw new ErrorDePedido(400, "Hay precios para renglones que no son de este pedido: recargá la pantalla y volvé a cargarlos.");
  }
  if (conPrecio.some((i) => !(Number(i.precio_unitario) >= 0))) throw new ErrorDePedido(400, "Hay un precio que no es un número.");
  if (reemplazar) await CotizacionItem.destroy({ where: { cotizacion_id: cot.id }, transaction });
  const factor = 1 + Number(cot.porcentaje_iva ?? 21) / 100;
  const porRenglon = new Map(conPrecio.map((i) => [Number(i.nota_pedido_item_id), i]));
  for (const [renglon, item] of porRenglon) {
    const precio = Number(item.precio_unitario);
    const cantidad = numeroONull(item.cantidad) ?? Number(validos.get(renglon).cantidad);
    const total = numeroONull(item.total) ?? redondear(precio * cantidad);
    const datos = {
      precio_unitario: precio,
      total,
      cantidad,
      precio_con_iva: numeroONull(item.precio_con_iva) ?? redondear(precio * factor),
      total_con_iva: numeroONull(item.total_con_iva) ?? redondear(total * factor),
      observaciones: item.observaciones || null,
    };
    const ya = reemplazar ? null : await CotizacionItem.findOne({ where: { cotizacion_id: cot.id, nota_pedido_item_id: renglon }, transaction });
    if (ya) await ya.update(datos, { transaction });
    else await CotizacionItem.create({ cotizacion_id: cot.id, nota_pedido_item_id: renglon, ...datos }, { transaction });
  }
  return porRenglon.size;
}

/**
 * La foto de lo que contestó el proveedor hasta ahora, para el historial de
 * rondas: precios, total final, condiciones y fecha.
 */
export function foto(cot, renglones) {
  const t = totalesDe(cot, renglones.map((r) => r.id));
  return {
    ronda: cot.ronda,
    fecha: (cot.recibida_at || cot.updatedAt || new Date()),
    precios: (cot.items || []).map((i) => ({
      nota_pedido_item_id: i.nota_pedido_item_id, precio_unitario: Number(i.precio_unitario), total: Number(i.total),
      total_con_iva: i.total_con_iva === null ? null : Number(i.total_con_iva),
    })),
    total_lista: numeroONull(cot.total_lista),
    descuento_porcentaje: numeroONull(cot.descuento_porcentaje),
    descuento_monto: numeroONull(cot.descuento_monto),
    total_final: numeroONull(cot.total_final),
    suma_renglones_con_iva: t.suma_renglones_con_iva,
    para_comparar: t.para_comparar,
    forma_pago: cot.forma_pago, plazo_entrega: cot.plazo_entrega, validez: cot.validez,
    flete: cot.flete, flete_monto: numeroONull(cot.flete_monto), iva_condicion: cot.iva_condicion,
    lectura_modelo: cot.lectura_modelo,
  };
}

/**
 * Las condiciones que manda la pantalla, validadas. Con `importes_con_iva` en
 * false, los importes se escribieron sin IVA y se pasan a con IVA (así se
 * guardan, para comparar a todos igual).
 */
export function condicionesDelPedido(body, porcentajeIva = 21) {
  const c = {};
  const factor = 1 + Number(porcentajeIva) / 100;
  const sinIva = body.importes_con_iva === false;
  for (const k of IMPORTES) {
    if (body[k] === undefined) continue;
    const n = numeroONull(body[k]);
    if (!vacio(body[k]) && n === null) throw new ErrorDePedido(400, "Hay un importe que no es un número.");
    if (n !== null && n < 0) throw new ErrorDePedido(400, "Los importes no pueden ser negativos.");
    c[k] = n === null ? null : redondear(sinIva && k !== "flete_monto" ? n * factor : n);
  }
  if (body.descuento_porcentaje !== undefined) {
    const n = numeroONull(body.descuento_porcentaje);
    if (n !== null && (n < 0 || n >= 100)) throw new ErrorDePedido(400, "El descuento tiene que ser un porcentaje entre 0 y 100.");
    c.descuento_porcentaje = n;
  }
  for (const k of TEXTOS) if (body[k] !== undefined) c[k] = String(body[k] ?? "").trim().slice(0, 250) || null;
  if (body.flete !== undefined) {
    if (!vacio(body.flete) && !FLETES.includes(body.flete)) throw new ErrorDePedido(400, "El flete tiene que ser: incluido, aparte, no incluye o no dice.");
    c.flete = body.flete || null;
  }
  if (body.iva_condicion !== undefined) {
    if (!vacio(body.iva_condicion) && !CONDICIONES_IVA.includes(body.iva_condicion)) throw new ErrorDePedido(400, "El IVA tiene que ser: incluido, discriminado o no dice.");
    c.iva_condicion = body.iva_condicion || null;
    c.tiene_iva = body.iva_condicion === "discriminado";
  }
  return c;
}

/**
 * Aplica lo que leyó la IA (utils/leerPresupuesto.js) a una cotización.
 *
 * Completa, no borra: un precio nuevo reemplaza al de su renglón y los demás
 * quedan; una condición nueva reemplaza a la anterior y lo que no vino queda.
 * Así un segundo archivo, o un "te lo dejo en $X" después del presupuesto,
 * completan la misma cotización. Con `compartida` (un presupuesto que cubría
 * varias subnotas y no decía de cuál era) no se tocan los totales: no se sabe
 * a qué parte corresponden.
 *
 * @returns {{ precios: number, cambio_estado: boolean }}
 */
export async function aplicarLectura(cot, lectura, { renglones, modelo, texto = null, compartida = false, nota_extra = null, transaction }) {
  const ids = new Set(renglones.map((r) => Number(r.id)));
  const precios = (lectura.precios || []).filter((p) => ids.has(Number(p.nota_pedido_item_id)));
  const guardados = await guardarPrecios(cot, precios, { renglones, transaction });

  const cambios = {
    auto_leida: true,
    lectura_modelo: modelo,
    lectura_confianza: lectura.confianza || null,
    lectura_motivo: lectura.confianza_motivo || null,
    lectura_fecha: new Date(),
    lectura: {
      codigo_pedido: lectura.codigo_pedido, moneda: lectura.moneda, renglones_sin_aparear: lectura.renglones_sin_aparear || [],
      compartida, observaciones: lectura.observaciones || null,
    },
  };
  if (lectura.iva_condicion && lectura.iva_condicion !== "no_dice") {
    cambios.iva_condicion = lectura.iva_condicion;
    cambios.tiene_iva = lectura.iva_condicion === "discriminado";
  } else if (!cot.iva_condicion) {
    cambios.iva_condicion = lectura.iva_condicion || "no_dice";
  }
  for (const k of ["forma_pago", "plazo_entrega", "validez"]) if (lectura[k]) cambios[k] = String(lectura[k]).slice(0, 250);
  if (lectura.flete && lectura.flete !== "no_dice") cambios.flete = lectura.flete;
  else if (!cot.flete) cambios.flete = "no_dice";
  if (lectura.flete_monto !== null && lectura.flete_monto !== undefined) cambios.flete_monto = lectura.flete_monto;
  if (lectura.descuento_porcentaje !== null && lectura.descuento_porcentaje !== undefined) cambios.descuento_porcentaje = lectura.descuento_porcentaje;
  if (!compartida) {
    for (const k of ["total_lista", "descuento_monto", "total_final"]) {
      if (lectura[k] !== null && lectura[k] !== undefined) cambios[k] = lectura[k];
    }
  }

  let obs = cot.observaciones;
  if (lectura.observaciones) obs = juntarObservaciones(obs, `[IA] ${lectura.observaciones}`);
  if (texto) obs = juntarObservaciones(obs, `• ${String(texto).trim()}`);
  if ((lectura.renglones_sin_aparear || []).length) {
    obs = juntarObservaciones(obs, `[IA] En el presupuesto hay renglones que no son de este pedido: ${lectura.renglones_sin_aparear.map((r) => r.descripcion).join(", ")}.`);
  }
  if (nota_extra) obs = juntarObservaciones(obs, nota_extra);
  cambios.observaciones = obs;

  // Contestó si trajo precios o un total; un mensaje sin nada de eso (solo la
  // forma de pago, por ejemplo) completa pero no cambia el estado.
  const contesto = guardados > 0 || cambios.total_final !== undefined;
  let cambio_estado = false;
  if (contesto && ["pendiente", "recotizando", "por_enviar"].includes(cot.estado)) {
    cambios.estado = "recibida";
    cambio_estado = true;
  }
  if (contesto) cambios.recibida_at = new Date();
  await cot.update(cambios, { transaction });
  return { precios: guardados, cambio_estado };
}

/**
 * Después de adjudicar: cada cotización "adjudicada" si es la elegida de su
 * subnota (y vuelve a "recibida" si dejó de serlo), y la nota "cerrada" cuando
 * todas sus subnotas están adjudicadas.
 */
export async function actualizarAdjudicacion(notaId, { transaction } = {}) {
  const subnotas = await Subnota.findAll({ where: { nota_pedido_id: notaId }, transaction });
  const elegidas = new Set(subnotas.map((s) => s.adjudicada_cotizacion_id).filter(Boolean));
  const cots = await Cotizacion.findAll({ where: { subnota_id: { [Op.in]: subnotas.map((s) => s.id) } }, transaction });
  for (const c of cots) {
    if (elegidas.has(c.id) && c.estado !== "adjudicada") await c.update({ estado: "adjudicada" }, { transaction });
    else if (!elegidas.has(c.id) && c.estado === "adjudicada") await c.update({ estado: "recibida" }, { transaction });
  }
  const nota = await NotaPedido.findByPk(notaId, { transaction });
  const todas = subnotas.length > 0 && subnotas.every((s) => s.adjudicada_cotizacion_id);
  if (todas && nota.estado === "en_cotizacion") await nota.update({ estado: "cerrada", cerrada_at: new Date() }, { transaction });
  else if (!todas && nota.estado === "cerrada") await nota.update({ estado: "en_cotizacion", cerrada_at: null }, { transaction });
  return { cerrada: todas };
}
