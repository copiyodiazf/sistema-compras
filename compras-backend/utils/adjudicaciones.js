// A quién se le compra cada rubro de una nota (models/Adjudicacion.js).
import Adjudicacion from "../models/Adjudicacion.js";
import Cotizacion from "../models/Cotizacion.js";

/**
 * rubro_id → cotizacion_id adjudicada, de una nota.
 *
 * Las notas adjudicadas antes de que existiera la adjudicación por rubro (o
 * traídas de Costos) no tienen filas: ahí la cotización marcada "adjudicada"
 * cuenta para los rubros en que cotizó algo.
 *
 * @param cotizaciones las de la nota, con `items` (nota_pedido_item_id)
 * @param itemsNota    los renglones de la nota (id, rubro_id)
 */
export async function adjudicadasDe(notaId, cotizaciones, itemsNota, { transaction } = {}) {
  const filas = await Adjudicacion.findAll({ where: { nota_pedido_id: notaId }, transaction });
  const mapa = new Map(filas.map((a) => [Number(a.rubro_id), Number(a.cotizacion_id)]));
  if (filas.length) return mapa;
  const rubroDe = new Map((itemsNota || []).map((i) => [Number(i.id), Number(i.rubro_id)]));
  for (const c of (cotizaciones || []).filter((x) => x.estado === "adjudicada")) {
    for (const ci of c.items || []) {
      const r = rubroDe.get(Number(ci.nota_pedido_item_id));
      if (r && !mapa.has(r)) mapa.set(r, Number(c.id));
    }
  }
  return mapa;
}

/**
 * El estado de cada cotización de la nota según sus adjudicaciones: adjudicada
 * si se le compra al menos un rubro; si dejó de tener alguno, vuelve a recibida.
 */
export async function recalcularEstados(notaId, { transaction } = {}) {
  const con = new Set((await Adjudicacion.findAll({ where: { nota_pedido_id: notaId }, transaction })).map((a) => Number(a.cotizacion_id)));
  for (const c of await Cotizacion.findAll({ where: { nota_pedido_id: notaId }, transaction })) {
    if (con.has(c.id) && c.estado !== "adjudicada") await c.update({ estado: "adjudicada" }, { transaction });
    else if (!con.has(c.id) && c.estado === "adjudicada") await c.update({ estado: "recibida" }, { transaction });
  }
}
