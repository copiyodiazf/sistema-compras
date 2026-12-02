// Las cotizaciones: una por subnota y proveedor (circuito nuevo, 02/12/2026).
//
// - Los cuadros comparativos son por subnota, con un resumen de la nota
//   (utils/cuadros.js). Se elige por el total final, todo con IVA.
// - Compras corrige precios y condiciones de cualquier cotización: lo que leyó
//   la IA es una propuesta.
// - Se adjudica la subnota; con todas adjudicadas, la nota se cierra.
// - "Pedir mejora": la cotización pasa a recotizando (ronda + 1) y lo que había
//   contestado queda en el historial.
import express from "express";
import multer from "multer";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import Cotizacion from "../models/Cotizacion.js";
import CotizacionItem from "../models/CotizacionItem.js";
import NotaPedido from "../models/NotaPedido.js";
import NotaPedidoItem from "../models/NotaPedidoItem.js";
import Subnota from "../models/Subnota.js";
import Proveedor from "../models/Proveedor.js";
import Obra from "../models/Obra.js";
import { authMiddleware } from "./auth.js";
import { hasRole } from "../middlewares/authorization.js";
import { mensajeParaPantalla } from "../utils/mensajeDeError.js";
import { ErrorDePedido, responderError } from "../utils/errores.js";
import { cuadrosDeNota, cuadroDeSubnota, cargarSubnotas, resumenDe, datosDeNota, totalesDe, elegirMejor, CON_RESPUESTA } from "../utils/cuadros.js";
import { guardarPrecios, condicionesDelPedido, aplicarLectura, foto, actualizarAdjudicacion } from "../utils/cotizaciones.js";
import { leerPresupuesto } from "../utils/leerPresupuesto.js";
import { cargarCotizacion, pdfDelPedido, nombreDelPdf, mandarMejora, textoMejoraSugerido, agrupar, textoDeEnvios } from "../utils/pedidoCotizacion.js";

const router = express.Router();
const upload = multer({ defParamCharset: "utf8", storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 10 } });

const COMPRAS = ["admin", "compras"];
const MIRAN = ["admin", "compras", "control_gestion"];

const renglonesDe = (cot) => (cot.subnota?.items || []).map((i) => ({
  id: i.id, descripcion: i.descripcion, cantidad: Number(i.cantidad), unidad: i.unidad, codigo: cot.subnota.codigo,
}));

/** La cotización con su subnota (y renglones), su nota y su proveedor. */
async function cotizacionPara(id, { transaction, nota = ["en_cotizacion", "cerrada"] } = {}) {
  const cot = await Cotizacion.findByPk(id, {
    include: [
      { model: Proveedor, as: "proveedor" },
      { model: Subnota, as: "subnota", include: [{ model: NotaPedidoItem, as: "items" }] },
      { model: NotaPedido, as: "notaPedido", include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }] },
      { model: CotizacionItem, as: "items" },
    ],
    transaction,
  });
  if (!cot) throw new ErrorDePedido(404, "Cotización no encontrada.");
  if (!cot.subnota) throw new ErrorDePedido(400, "Esta cotización es del circuito anterior (sin subnota): no se puede usar en el circuito nuevo.");
  if (nota && !nota.includes(cot.notaPedido?.estado)) {
    throw new ErrorDePedido(400, cot.notaPedido?.estado === "enviada"
      ? "La nota todavía no se autorizó: no se cargan precios hasta que salgan los pedidos."
      : "Esta nota no está en cotización.");
  }
  return cot;
}

// GET /api/cotizaciones/cuadros?obra_id= — las notas para Compras: las que
// esperan que las autorice y las que están en cotización o cerradas, cada una
// con el resumen de sus subnotas.
router.get("/cuadros", authMiddleware, hasRole(MIRAN), async (req, res) => {
  try {
    const where = { estado: { [Op.in]: ["enviada", "en_cotizacion", "cerrada"] } };
    if (req.query.obra_id) where.obra_id = req.query.obra_id;
    const notas = await NotaPedido.findAll({
      where,
      include: [{ model: Obra, as: "obra", attributes: ["id", "nombre"] }, { model: NotaPedidoItem, as: "items", attributes: ["id"] }],
      order: [["createdAt", "DESC"]],
    });
    const resultado = [];
    for (const nota of notas) {
      const subnotas = nota.estado === "enviada" ? [] : (await cargarSubnotas(nota.id)).map(({ subnota, cots }) => cuadroDeSubnota(subnota, cots));
      resultado.push({ ...datosDeNota(nota), renglones: nota.items.length, resumen: resumenDe(subnotas) });
    }
    res.json(resultado);
  } catch (err) {
    responderError(res, err, "Error al armar los cuadros comparativos");
  }
});

// GET /api/cotizaciones/nota/:notaId — las cotizaciones de una nota
router.get("/nota/:notaId", authMiddleware, hasRole(MIRAN), async (req, res) => {
  try {
    const cotizaciones = await Cotizacion.findAll({
      where: { nota_pedido_id: req.params.notaId },
      include: [{ model: Proveedor, as: "proveedor" }, { model: CotizacionItem, as: "items" }, { model: Subnota, as: "subnota", attributes: ["id", "codigo", "nombre"] }],
      order: [["subnota_id", "ASC"], ["id", "ASC"]],
    });
    res.json(cotizaciones);
  } catch (err) {
    responderError(res, err, "Error al obtener cotizaciones");
  }
});

// GET /api/cotizaciones/nota/:notaId/cuadros — un cuadro por subnota y el resumen
router.get("/nota/:notaId/cuadros", authMiddleware, hasRole(MIRAN), async (req, res) => {
  try {
    const r = await cuadrosDeNota(req.params.notaId);
    if (!r) return res.status(404).json({ message: "Nota no encontrada" });
    res.json(r);
  } catch (err) {
    responderError(res, err, "Error al armar el cuadro comparativo");
  }
});

// GET /api/cotizaciones/:id — una cotización, con los renglones de su subnota
router.get("/:id", authMiddleware, hasRole(MIRAN), async (req, res) => {
  try {
    const cot = await cotizacionPara(req.params.id, { nota: null });
    const renglones = renglonesDe(cot).sort((a, b) => a.id - b.id);
    res.json({
      ...cot.toJSON(),
      renglones,
      totales: totalesDe(cot, renglones.map((r) => r.id)),
    });
  } catch (err) {
    responderError(res, err, "Error al obtener la cotización");
  }
});

// PUT /api/cotizaciones/:id — Compras corrige (o carga a mano) los precios y las condiciones.
// Body: {
//   items?: [{ nota_pedido_item_id, precio_unitario, cantidad? }]  reemplazan a todos los que había
//   importes_con_iva?: boolean   los precios e importes que se escribieron, ¿con IVA? (por defecto, sin IVA)
//   total_lista?, descuento_porcentaje?, descuento_monto?, total_final?, forma_pago?, plazo_entrega?,
//   validez?, flete?, flete_monto?, iva_condicion?, observaciones?, fecha?
// }
// No cambia la nota, la subnota, el proveedor ni el estado de adjudicación.
router.put("/:id", authMiddleware, hasRole(COMPRAS), async (req, res) => {
  try {
    const id = await sequelize.transaction(async (t) => {
      const cot = await cotizacionPara(req.params.id, { transaction: t });
      const body = req.body || {};
      const cambios = condicionesDelPedido(body, cot.porcentaje_iva);
      if (body.observaciones !== undefined) cambios.observaciones = String(body.observaciones || "").trim() || null;
      if (body.fecha) cambios.fecha = body.fecha;
      let guardados = 0;
      if (Array.isArray(body.items)) {
        const factor = 1 + Number(cot.porcentaje_iva ?? 21) / 100;
        const conIva = body.importes_con_iva === true;
        const items = body.items.map((i) => ({
          nota_pedido_item_id: i.nota_pedido_item_id,
          cantidad: i.cantidad,
          // Los precios se guardan sin IVA; si se escribieron con IVA, se les saca.
          precio_unitario: i.precio_unitario === "" || i.precio_unitario === null || i.precio_unitario === undefined
            ? i.precio_unitario
            : conIva ? Math.round((Number(i.precio_unitario) / factor) * 100) / 100 : Number(i.precio_unitario),
        }));
        guardados = await guardarPrecios(cot, items, { reemplazar: true, renglones: renglonesDe(cot), transaction: t });
      }
      const contesto = guardados > 0 || (cambios.total_final ?? null) !== null;
      if (contesto && ["pendiente", "recotizando"].includes(cot.estado)) {
        cambios.estado = "recibida";
        cambios.recibida_at = new Date();
      }
      await cot.update(cambios, { transaction: t });
      return cot.id;
    });
    const cot = await cotizacionPara(id, { nota: null });
    res.json({ ...cot.toJSON(), totales: totalesDe(cot, renglonesDe(cot).map((r) => r.id)) });
  } catch (err) {
    responderError(res, err, "Error al guardar la cotización");
  }
});

// POST /api/cotizaciones/:id/importar-archivo — el presupuesto llegó por otro
// lado (mail, en mano): se sube y lo lee la IA, igual que si hubiera llegado
// por WhatsApp. Se guarda en la cotización y se corrige en el cuadro.
// multipart/form-data: archivos (uno o más), texto (opcional)
router.post("/:id/importar-archivo", authMiddleware, hasRole(COMPRAS), (req, res, next) => {
  upload.array("archivos", 10)(req, res, (err) => {
    if (err?.code === "LIMIT_FILE_SIZE") return res.status(400).json({ message: "Archivo demasiado grande (máx. 15 MB por archivo)." });
    if (err) return res.status(400).json({ message: "No se pudieron recibir los archivos." });
    next();
  });
}, async (req, res) => {
  try {
    const texto = String(req.body?.texto || "").trim();
    if (!req.files?.length && !texto) return res.status(400).json({ message: "No llegó ningún archivo." });
    const cot = await cotizacionPara(req.params.id);
    if (cot.estado === "adjudicada") return res.status(400).json({ message: "Esa cotización ya está adjudicada." });
    const renglones = renglonesDe(cot);
    const lectura = await leerPresupuesto({
      archivos: (req.files || []).map((f) => ({ buffer: f.buffer, mimetype: f.mimetype })), texto, renglones,
    });
    if (!lectura.ok) return res.status(422).json({ message: `No se pudo leer el presupuesto: ${lectura.razon} Cargalo a mano.` });
    const r = await sequelize.transaction((t) => aplicarLectura(cot, lectura.lectura, { renglones, modelo: lectura.modelo, texto: texto || null, transaction: t }));
    const l = lectura.lectura;
    res.json({
      ok: true,
      message: `Se leyeron ${r.precios} precio(s) de ${renglones.length} con ${lectura.modelo} (confianza ${l.confianza}).` +
        (l.renglones_sin_aparear.length ? ` Hay ${l.renglones_sin_aparear.length} renglón(es) del presupuesto que no son de este pedido.` : "") +
        " Revisalo en el cuadro.",
      modelo: lectura.modelo, modelos: lectura.modelos, releida: lectura.releida, motivo_relectura: lectura.motivo_relectura,
      confianza: l.confianza, confianza_motivo: l.confianza_motivo, precios: r.precios, renglones_sin_aparear: l.renglones_sin_aparear,
    });
  } catch (err) {
    if (err instanceof ErrorDePedido) return responderError(res, err, "");
    console.error("Error leyendo el presupuesto:", err);
    res.status(500).json({ message: mensajeParaPantalla(err, "Error al leer el presupuesto.") });
  }
});

// PUT /api/cotizaciones/:id/adjudicar — a este proveedor se le compra su subnota.
// Adjudicar otra vez la misma subnota cambia el proveedor. Con todas las
// subnotas adjudicadas, la nota queda cerrada.
router.put("/:id/adjudicar", authMiddleware, hasRole(COMPRAS), async (req, res) => {
  try {
    const r = await sequelize.transaction(async (t) => {
      const cot = await cotizacionPara(req.params.id, { transaction: t });
      if (!CON_RESPUESTA.includes(cot.estado)) {
        throw new ErrorDePedido(400, `${cot.proveedor?.nombre || "Ese proveedor"} todavía no contestó: no hay qué adjudicarle.`);
      }
      const t2 = totalesDe(cot, renglonesDe(cot).map((x) => x.id));
      if (!t2.renglones_cotizados && t2.para_comparar === null) {
        throw new ErrorDePedido(400, `${cot.proveedor?.nombre || "Ese proveedor"} no tiene precios cargados: cargalos antes de adjudicar.`);
      }
      await cot.subnota.update({ estado: "adjudicada", adjudicada_cotizacion_id: cot.id, adjudicada_por_id: req.user.id, adjudicada_at: new Date() }, { transaction: t });
      const { cerrada } = await actualizarAdjudicacion(cot.nota_pedido_id, { transaction: t });
      return { cerrada, texto: `${cot.subnota.codigo} (${cot.subnota.nombre}): adjudicada a ${cot.proveedor?.nombre || "el proveedor"}.` };
    });
    res.json({ ok: true, cerrada: r.cerrada, message: r.cerrada ? `${r.texto} Todas las subnotas están adjudicadas: la nota quedó cerrada.` : r.texto });
  } catch (err) {
    responderError(res, err, "Error al adjudicar");
  }
});

/** El mejor total de las OTRAS cotizaciones de la subnota (para el pedido de mejora). */
async function mejorDeLosOtros(cot) {
  const cots = await Cotizacion.findAll({ where: { subnota_id: cot.subnota_id, id: { [Op.ne]: cot.id } }, include: [{ model: CotizacionItem, as: "items" }] });
  const ids = renglonesDe(cot).map((r) => r.id);
  const filas = cots.map((c) => ({ estado: c.estado, ...totalesDe(c, ids) }));
  return elegirMejor(filas)?.para_comparar ?? null;
}

// GET /api/cotizaciones/:id/mejora — el texto sugerido para pedirle que mejore
router.get("/:id/mejora", authMiddleware, hasRole(COMPRAS), async (req, res) => {
  try {
    const cot = await cotizacionPara(req.params.id);
    const mejor = await mejorDeLosOtros(cot);
    const propio = totalesDe(cot, renglonesDe(cot).map((r) => r.id)).para_comparar;
    res.json({
      mejor_total: mejor,
      propio_total: propio,
      texto_con_mejor: textoMejoraSugerido({ proveedor: cot.proveedor, subnota: cot.subnota, mejorTotal: mejor }),
      texto_sin_mejor: textoMejoraSugerido({ proveedor: cot.proveedor, subnota: cot.subnota, mejorTotal: null }),
    });
  } catch (err) {
    responderError(res, err, "Error al armar el pedido de mejora");
  }
});

// POST /api/cotizaciones/:id/pedir-mejora — { texto }
// Lo que contestó queda en el historial (precios, total final, condiciones y
// fecha); la cotización pasa a recotizando, ronda + 1, y se le manda el texto
// por WhatsApp (o queda para mandar a mano). La respuesta nueva se lee igual.
router.post("/:id/pedir-mejora", authMiddleware, hasRole(COMPRAS), async (req, res) => {
  try {
    const texto = String(req.body?.texto || "").trim();
    if (!texto) return res.status(400).json({ message: "Escribí el mensaje para el proveedor." });
    const id = await sequelize.transaction(async (t) => {
      const cot = await cotizacionPara(req.params.id, { transaction: t, nota: ["en_cotizacion"] });
      if (cot.estado !== "recibida") {
        throw new ErrorDePedido(400, cot.estado === "recotizando"
          ? "Ya se le pidió que mejore: esperá su respuesta (o reenviale el mensaje)."
          : "Se le pide mejora a un proveedor que ya contestó y no está adjudicado.");
      }
      const historial = [...(cot.historial || []), { ...foto(cot, renglonesDe(cot)), mejora_pedida: { texto: texto.slice(0, 1000), fecha: new Date() } }];
      // recibida_at se borra: vuelve a tener fecha cuando conteste la ronda nueva.
      await cot.update({ historial, ronda: (cot.ronda || 1) + 1, estado: "recotizando", recibida_at: null }, { transaction: t });
      return cot.id;
    });
    const envio = await mandarMejora(await cargarCotizacion(id), texto.slice(0, 1000));
    res.json({ ok: true, envio, message: `Pedido de mejora registrado. ${textoDeEnvios(agrupar([envio]))}` });
  } catch (err) {
    responderError(res, err, "Error al pedir la mejora");
  }
});

// PUT /api/cotizaciones/:id/enviado-a-mano — Compras avisa que el último
// mensaje (pedido o mejora) lo mandó a mano por WhatsApp.
router.put("/:id/enviado-a-mano", authMiddleware, hasRole(COMPRAS), async (req, res) => {
  try {
    const cot = await cotizacionPara(req.params.id, { nota: ["en_cotizacion"] });
    if (cot.estado === "por_enviar") return res.status(400).json({ message: "La nota todavía no se autorizó." });
    await cot.update({ envio_estado: "a_mano", envio_via: "a_mano", envio_fecha: new Date(), envio_motivo: null, envio_tipo: cot.envio_tipo || "pedido" });
    res.json({ ok: true, message: `Anotado: el mensaje a ${cot.proveedor?.nombre || "el proveedor"} se mandó a mano.` });
  } catch (err) {
    responderError(res, err, "Error al anotar el envío");
  }
});

// GET /api/cotizaciones/:id/pdf — el PDF del pedido de esa subnota (para mandarlo a mano)
router.get("/:id/pdf", authMiddleware, hasRole(COMPRAS), async (req, res) => {
  try {
    const cot = await cargarCotizacion(req.params.id);
    if (!cot?.subnota) return res.status(404).json({ message: "Pedido no encontrado." });
    const pdf = await pdfDelPedido(cot);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${nombreDelPdf(cot.subnota)}"`);
    res.send(pdf);
  } catch (err) {
    responderError(res, err, "Error al armar el PDF del pedido");
  }
});

// DELETE /api/cotizaciones/:id — borrar una cotización que no sirve (no la adjudicada)
router.delete("/:id", authMiddleware, hasRole(COMPRAS), async (req, res) => {
  try {
    await sequelize.transaction(async (t) => {
      const cot = await Cotizacion.findByPk(req.params.id, { include: [{ model: Subnota, as: "subnota" }], transaction: t });
      if (!cot) throw new ErrorDePedido(404, "Cotización no encontrada.");
      if (cot.estado === "adjudicada" || cot.subnota?.adjudicada_cotizacion_id === cot.id) {
        throw new ErrorDePedido(400, "Es la adjudicada: adjudicá otra antes de borrarla.");
      }
      await CotizacionItem.destroy({ where: { cotizacion_id: cot.id }, transaction: t });
      await cot.destroy({ transaction: t });
    });
    res.json({ ok: true, message: "Cotización borrada." });
  } catch (err) {
    responderError(res, err, "Error al borrar la cotización");
  }
});

export default router;
