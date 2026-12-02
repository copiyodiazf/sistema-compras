// Los cuadros comparativos (circuito nuevo, 02/12/2026): uno por subnota, con
// los renglones contra los proveedores de esa subnota, y un resumen de la nota.
//
// ── Cómo se elige el mejor ───────────────────────────────────────────────
// Todo se compara CON IVA (lo que se paga), así un proveedor que discrimina el
// IVA y uno que no quedan con el mismo criterio:
//   - si el proveedor dio un total final (por ejemplo "con el descuento te queda
//     en $X"), se compara ese;
//   - si no, la suma de sus renglones con IVA, menos el descuento si dio uno;
//   - más el flete, si lo cobra aparte y dijo cuánto.
// Gana el menor entre los que cotizaron todo (todos los renglones, o un total
// final sin precios por renglón); si ninguno cotizó todo, el menor de los que
// hay. Una cotización que cotizó solo una parte se marca, para que no gane
// "barata" por incompleta.
import { Op } from "sequelize";
import NotaPedido from "../models/NotaPedido.js";
import NotaPedidoItem from "../models/NotaPedidoItem.js";
import Subnota from "../models/Subnota.js";
import Cotizacion from "../models/Cotizacion.js";
import CotizacionItem from "../models/CotizacionItem.js";
import Proveedor from "../models/Proveedor.js";
import Obra from "../models/Obra.js";
import { linkAMano } from "./pedidoCotizacion.js";

export const CON_RESPUESTA = ["recibida", "recotizando", "adjudicada"];

const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const redondear = (v) => (v === null ? null : Math.round(v * 100) / 100);

/**
 * Los totales de una cotización para compararla, todos CON IVA.
 * @param cot         con `items` (los precios) y las condiciones
 * @param renglonesIds los renglones de la subnota
 */
export function totalesDe(cot, renglonesIds) {
  const factor = 1 + Number(cot.porcentaje_iva ?? 21) / 100;
  const ids = new Set(renglonesIds.map(Number));
  const items = (cot.items || []).filter((i) => ids.has(Number(i.nota_pedido_item_id)));
  const suma = items.reduce((s, i) => s + Number(i.total || 0), 0);
  const sumaConIva = items.reduce((s, i) => s + (num(i.total_con_iva) ?? Number(i.total || 0) * factor), 0);
  const totalFinal = num(cot.total_final);
  const descPct = num(cot.descuento_porcentaje);
  const descMonto = num(cot.descuento_monto);
  let base = null, criterio = null;
  if (totalFinal !== null) {
    base = totalFinal; criterio = "el total final";
  } else if (items.length) {
    base = sumaConIva; criterio = "la suma de los renglones";
    if (descPct) { base = base * (1 - descPct / 100); criterio += " con el descuento"; }
    else if (descMonto) { base = base - descMonto; criterio += " con el descuento"; }
  }
  const flete = cot.flete === "aparte" && num(cot.flete_monto) > 0 ? num(cot.flete_monto) : 0;
  if (base !== null && flete) criterio += " más el flete";
  return {
    suma_renglones: items.length ? redondear(suma) : null,
    suma_renglones_con_iva: items.length ? redondear(sumaConIva) : null,
    renglones_cotizados: items.length,
    renglones_total: ids.size,
    // Cotizó todo: todos los renglones, o un total final sin precios por
    // renglón ("todo te queda en $X"). Un total final con algunos renglones
    // sin cotizar no la completa: ese total es solo de lo que cotizó.
    completa: ids.size > 0 && (items.length === ids.size || (totalFinal !== null && items.length === 0)),
    flete_sumado: flete || null,
    para_comparar: base === null ? null : redondear(base + flete),
    criterio,
  };
}

/** De las cotizaciones con un total para comparar, la mejor (ver arriba). */
export function elegirMejor(filas) {
  const con = filas.filter((f) => CON_RESPUESTA.includes(f.estado) && f.para_comparar !== null);
  const completas = con.filter((f) => f.completa);
  const entre = completas.length ? completas : con;
  return entre.reduce((m, f) => (!m || f.para_comparar < m.para_comparar ? f : m), null);
}

/**
 * Lo que cambió entre la ronda anterior y esta, si se le pidió que mejore. Solo
 * cuenta como respuesta lo que llegó DESPUÉS del pedido de mejora (al pedirla
 * se borra recibida_at; la fecha de la ronda anterior queda en el historial):
 * si se la adjudicó mientras esperaba, sigue "esperando respuesta", no "quedó igual".
 */
function cambioDeRonda(cot, paraComparar) {
  const historial = cot.historial || [];
  if (!historial.length) return null;
  const antes = historial[historial.length - 1];
  const contesto = !!cot.recibida_at && cot.estado !== "recotizando";
  return {
    ronda: cot.ronda,
    antes: num(antes.para_comparar),
    ahora: contesto ? paraComparar : null,
    esperando: !contesto,
  };
}

/**
 * El cuadro de una subnota.
 * @param subnota   con `items` (los renglones)
 * @param cots      sus cotizaciones, con `proveedor` e `items`
 */
export function cuadroDeSubnota(subnota, cots) {
  const renglones = [...(subnota.items || [])].sort((a, b) => a.id - b.id);
  const ids = renglones.map((r) => r.id);
  const proveedores = cots.map((c) => {
    const t = totalesDe(c, ids);
    return {
      cotizacion_id: c.id,
      proveedor_id: c.proveedor_id,
      nombre: c.proveedor?.nombre || "",
      estado: c.estado,
      ronda: c.ronda,
      envio_estado: c.envio_estado,
      ...t,
      total_lista: num(c.total_lista),
      descuento_porcentaje: num(c.descuento_porcentaje),
      descuento_monto: num(c.descuento_monto),
      total_final: num(c.total_final),
      forma_pago: c.forma_pago,
      plazo_entrega: c.plazo_entrega,
      validez: c.validez,
      flete: c.flete,
      flete_monto: num(c.flete_monto),
      iva_condicion: c.iva_condicion,
      tiene_iva: !!c.tiene_iva,
      porcentaje_iva: num(c.porcentaje_iva) ?? 21,
      observaciones: c.observaciones,
      lectura_modelo: c.lectura_modelo,
      lectura_confianza: c.lectura_confianza,
      lectura_motivo: c.lectura_motivo,
      auto_leida: !!c.auto_leida,
      recibida_at: c.recibida_at,
      historial: c.historial || [],
      cambio: cambioDeRonda(c, t.para_comparar),
      adjudicada: subnota.adjudicada_cotizacion_id === c.id,
    };
  });
  const mejor = elegirMejor(proveedores);
  for (const p of proveedores) p.es_mejor = !!mejor && p.cotizacion_id === mejor.cotizacion_id;

  const conRespuesta = new Set(proveedores.filter((p) => CON_RESPUESTA.includes(p.estado)).map((p) => p.cotizacion_id));
  const filas = renglones.map((r) => {
    const precios = cots.filter((c) => conRespuesta.has(c.id)).map((c) => {
      const ci = (c.items || []).find((i) => Number(i.nota_pedido_item_id) === r.id);
      return ci ? {
        cotizacion_id: c.id, proveedor_id: c.proveedor_id,
        precio_unitario: Number(ci.precio_unitario), total: Number(ci.total),
        cantidad: num(ci.cantidad), precio_con_iva: num(ci.precio_con_iva), total_con_iva: num(ci.total_con_iva),
      } : null;
    }).filter(Boolean);
    const minimo = precios.length ? Math.min(...precios.map((p) => p.precio_unitario)) : null;
    for (const p of precios) p.es_mejor = p.precio_unitario === minimo;
    return { id: r.id, descripcion: r.descripcion, cantidad: Number(r.cantidad), unidad: r.unidad, observaciones: r.observaciones, precios };
  });

  const adjudicada = proveedores.find((p) => p.adjudicada) || null;
  return {
    id: subnota.id,
    numero: subnota.numero,
    codigo: subnota.codigo,
    nombre: subnota.nombre,
    estado: subnota.estado,
    renglones: filas,
    proveedores,
    mejor_cotizacion_id: mejor?.cotizacion_id ?? null,
    adjudicada_cotizacion_id: subnota.adjudicada_cotizacion_id ?? null,
    respondieron: conRespuesta.size,
    ganador: adjudicada || mejor || null,
  };
}

/** Las subnotas de una nota con sus renglones y sus cotizaciones (proveedor y precios). */
export async function cargarSubnotas(notaId, { transaction } = {}) {
  const subnotas = await Subnota.findAll({
    where: { nota_pedido_id: notaId },
    include: [{ model: NotaPedidoItem, as: "items" }],
    order: [["numero", "ASC"]],
    transaction,
  });
  const cots = subnotas.length ? await Cotizacion.findAll({
    where: { subnota_id: { [Op.in]: subnotas.map((s) => s.id) } },
    include: [{ model: Proveedor, as: "proveedor" }, { model: CotizacionItem, as: "items" }],
    order: [["id", "ASC"]],
    transaction,
  }) : [];
  return subnotas.map((s) => ({ subnota: s, cots: cots.filter((c) => c.subnota_id === s.id) }));
}

/** Los cuadros de todas las subnotas de una nota y el resumen. */
export async function cuadrosDeNota(notaId) {
  const nota = await NotaPedido.findByPk(notaId, { include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }] });
  if (!nota) return null;
  const subnotas = (await cargarSubnotas(nota.id)).map(({ subnota, cots }) => cuadroDeSubnota(subnota, cots));
  return { nota: datosDeNota(nota), subnotas, resumen: resumenDe(subnotas) };
}

export const datosDeNota = (nota) => ({
  id: nota.id, numero: nota.numero, fecha: nota.fecha, estado: nota.estado,
  obra_id: nota.obra_id, obra: nota.obra?.nombre || "", motivo_rechazo: nota.motivo_rechazo,
});

/** Cada subnota con su ganador (el adjudicado, o el mejor hasta ahora) y el total de la nota. */
export function resumenDe(subnotas) {
  const filas = subnotas.map((s) => ({
    subnota_id: s.id,
    codigo: s.codigo,
    nombre: s.nombre,
    estado: s.estado,
    proveedores: s.proveedores.length,
    respondieron: s.respondieron,
    ganador: s.ganador ? s.ganador.nombre : null,
    cotizacion_id: s.ganador ? s.ganador.cotizacion_id : null,
    total: s.ganador ? s.ganador.para_comparar : null,
    adjudicada: !!s.adjudicada_cotizacion_id,
  }));
  const suma = (lista) => redondear(lista.reduce((t, f) => t + (f.total || 0), 0));
  return {
    subnotas: filas,
    total_nota: suma(filas.filter((f) => f.total !== null)),
    total_adjudicado: suma(filas.filter((f) => f.adjudicada)),
    todas_adjudicadas: filas.length > 0 && filas.every((f) => f.adjudicada),
  };
}

/** Para la pantalla de la nota: cada subnota con sus renglones y sus proveedores (estado del pedido). */
export async function subnotasParaPantalla(nota, { conTelefonos = true } = {}) {
  const lista = await cargarSubnotas(nota.id);
  return lista.map(({ subnota: s, cots }) => ({
    id: s.id, numero: s.numero, codigo: s.codigo, nombre: s.nombre, rubro_id: s.rubro_id, estado: s.estado,
    adjudicada_cotizacion_id: s.adjudicada_cotizacion_id,
    items: [...s.items].sort((a, b) => a.id - b.id).map((i) => ({
      id: i.id, descripcion: i.descripcion, cantidad: Number(i.cantidad), unidad: i.unidad, rubro_id: i.rubro_id, observaciones: i.observaciones,
    })),
    proveedores: cots.map((c) => ({
      cotizacion_id: c.id,
      proveedor_id: c.proveedor_id,
      nombre: c.proveedor?.nombre || "",
      telefono: conTelefonos ? c.proveedor?.telefono || null : undefined,
      estado: c.estado,
      ronda: c.ronda,
      envio_estado: c.envio_estado,
      envio_tipo: c.envio_tipo,
      envio_via: c.envio_via,
      envio_motivo: c.envio_motivo,
      envio_fecha: c.envio_fecha,
      recibida_at: c.recibida_at,
      con_precios: (c.items || []).length > 0 || c.total_final !== null,
      lectura_modelo: c.lectura_modelo,
      lectura_confianza: c.lectura_confianza,
      adjudicada: s.adjudicada_cotizacion_id === c.id,
      // Para mandarlo a mano: el link de WhatsApp con el texto ya escrito. Solo
      // mientras se espera su respuesta: al que ya contestó no hay que mandarle nada.
      a_mano: conTelefonos && ["para_mandar_a_mano", "fallo", "sin_enviar"].includes(c.envio_estado) && ["pendiente", "recotizando"].includes(c.estado)
        ? linkAMano(c, { nota, subnota: s, items: s.items })
        : null,
    })),
  }));
}
