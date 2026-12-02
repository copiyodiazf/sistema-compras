import express from "express";
import multer from "multer";
import { Op } from "sequelize";
import { sequelize } from "../database.js";
import Cotizacion from "../models/Cotizacion.js";
import CotizacionItem from "../models/CotizacionItem.js";
import NotaPedido from "../models/NotaPedido.js";
import NotaPedidoItem from "../models/NotaPedidoItem.js";
import Proveedor from "../models/Proveedor.js";
import Rubro from "../models/Rubro.js";
import Obra from "../models/Obra.js";
import Adjudicacion from "../models/Adjudicacion.js";
import { authMiddleware } from "./auth.js";
import { hasRole } from "../middlewares/authorization.js";
import { parsearMultiplesArchivos } from "../utils/parsearPresupuesto.js";
import { hoyArgentina } from "../utils/fechas.js";
import { mensajeParaPantalla } from "../utils/mensajeDeError.js";
import { adjudicadasDe, recalcularEstados } from "../utils/adjudicaciones.js";

const router = express.Router();
const upload = multer({ defParamCharset: "utf8", storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

// Wrapper que convierte errores de multer en respuestas JSON claras
function uploadArray(field, maxCount) {
  return (req, res, next) => {
    upload.array(field, maxCount)(req, res, (err) => {
      if (err) {
        if (err.code === "LIMIT_FILE_SIZE") {
          return res.status(400).json({ message: "Archivo demasiado grande (máx. 15MB por archivo)." });
        }
        return res.status(400).json({ message: err.message || "Error al subir archivos." });
      }
      next();
    });
  };
}

// ── Lo común de cargar y corregir precios (revisión del 30/11/2026) ──────────
//
// - Una cotización por proveedor y nota: lo que llega después completa o
//   corrige esa misma (antes cada guardado creaba otra y el cuadro podía
//   mostrar el precio viejo).
// - Cada precio tiene que ser de un renglón de ESA nota.
// - De la cotización se cambia solo lo que es de ella: antes la edición
//   aceptaba cualquier campo, y se la podía pasar a otra nota o marcar
//   adjudicada sin pasar por la adjudicación.
// - Todo junto o nada: si algo falla a mitad, no queda una cotización a medias.

class ErrorDePedido extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function responder(res, err, texto) {
  if (err instanceof ErrorDePedido) return res.status(err.status).json({ message: err.message });
  if (err?.name === "SequelizeUniqueConstraintError") {
    return res.status(409).json({ message: "Ese proveedor ya tiene una cotización en esta nota: corregí esa." });
  }
  console.error(texto, err);
  return res.status(500).json({ message: texto });
}

const CAMPOS_COTIZACION = ["fecha", "observaciones", "tiene_iva", "porcentaje_iva"];
const conProveedorEItems = { include: [{ model: Proveedor, as: "proveedor" }, { model: CotizacionItem, as: "items" }] };

const vacio = (v) => v === undefined || v === null || v === "";
const tienePrecio = (i) => i && i.nota_pedido_item_id && !vacio(i.precio_unitario);
const numeroONull = (v) => (vacio(v) ? null : Number(v));

async function notaAprobada(notaId, transaction) {
  const nota = await NotaPedido.findByPk(notaId, { transaction });
  if (!nota) throw new ErrorDePedido(404, "Nota no encontrada");
  if (nota.estado !== "aprobada") throw new ErrorDePedido(400, "Solo se pueden cargar cotizaciones para notas aprobadas.");
  return nota;
}

async function proveedorExistente(id, transaction) {
  const p = await Proveedor.findByPk(id, { transaction });
  if (!p) throw new ErrorDePedido(400, "Ese proveedor no existe.");
  return p;
}

// Que cada precio sea de un renglón de esta nota.
async function verificarRenglones(notaId, items, transaction) {
  const deLaNota = new Set((await NotaPedidoItem.findAll({ where: { nota_pedido_id: notaId }, attributes: ["id"], transaction })).map((i) => i.id));
  if ((items || []).some((i) => i?.nota_pedido_item_id && !deLaNota.has(Number(i.nota_pedido_item_id)))) {
    throw new ErrorDePedido(400, "Hay precios para renglones que no son de esta nota: recargá la pantalla y volvé a cargarlos.");
  }
}

/**
 * Guarda los precios de una cotización. Cada uno reemplaza al que había para ese
 * renglón; los demás quedan (con `reemplazar`, quedan solo estos).
 * @returns cuántos precios guardó
 */
async function guardarPrecios(cot, items, { reemplazar = false, transaction }) {
  if (reemplazar) await CotizacionItem.destroy({ where: { cotizacion_id: cot.id }, transaction });
  const porRenglon = new Map((items || []).filter(tienePrecio).map((i) => [Number(i.nota_pedido_item_id), i]));
  for (const [renglon, item] of porRenglon) {
    const precio = Number(item.precio_unitario);
    const datos = {
      precio_unitario: precio,
      total: vacio(item.total) ? precio : Number(item.total),
      cantidad: numeroONull(item.cantidad),
      precio_con_iva: numeroONull(item.precio_con_iva),
      total_con_iva: numeroONull(item.total_con_iva),
      observaciones: item.observaciones || null,
    };
    const ya = reemplazar ? null : await CotizacionItem.findOne({ where: { cotizacion_id: cot.id, nota_pedido_item_id: renglon }, transaction });
    if (ya) await ya.update(datos, { transaction });
    else await CotizacionItem.create({ cotizacion_id: cot.id, nota_pedido_item_id: renglon, ...datos }, { transaction });
  }
  return porRenglon.size;
}

const juntarObservaciones = (antes, nueva) => {
  const n = String(nueva || "").trim();
  if (!n) return antes || null;
  if (!antes) return n;
  return antes.includes(n) ? antes : `${antes}\n${n}`;
};

// ⚠️ IMPORTANTE: declarar /nota/:notaId/cuadro ANTES de /:id
//    para evitar que Express interprete "nota" como un :id

// GET /api/cotizaciones/nota/:notaId — lista todas las cotizaciones de una nota
router.get(
  "/nota/:notaId",
  authMiddleware,
  hasRole(["admin", "compras", "control_gestion"]),
  async (req, res) => {
    try {
      const cotizaciones = await Cotizacion.findAll({
        where: { nota_pedido_id: req.params.notaId },
        include: [
          { model: Proveedor, as: "proveedor" },
          {
            model: CotizacionItem,
            as: "items",
            include: [
              {
                model: NotaPedidoItem,
                as: "notaPedidoItem",
                include: [{ model: Rubro, as: "rubro" }],
              },
            ],
          },
        ],
        order: [["createdAt", "ASC"]],
      });
      res.json(cotizaciones);
    } catch (err) {
      console.error("Error obteniendo cotizaciones:", err);
      res.status(500).json({ message: "Error al obtener cotizaciones" });
    }
  }
);

// GET /api/cotizaciones/nota/:notaId/cuadro — cuadro comparativo
router.get(
  "/nota/:notaId/cuadro",
  authMiddleware,
  hasRole(["admin", "compras", "control_gestion"]),
  async (req, res) => {
    try {
      const nota = await NotaPedido.findByPk(req.params.notaId, {
        include: [
          {
            model: NotaPedidoItem,
            as: "items",
            include: [{ model: Rubro, as: "rubro" }],
          },
        ],
      });
      if (!nota) return res.status(404).json({ message: "Nota no encontrada" });

      const cotizaciones = await Cotizacion.findAll({
        where: {
          nota_pedido_id: req.params.notaId,
          estado: { [Op.in]: ["recibida", "adjudicada"] },
        },
        include: [
          { model: Proveedor, as: "proveedor" },
          { model: CotizacionItem, as: "items" },
        ],
        order: [["id", "ASC"]],
      });
      // A quién se le compra cada rubro (models/Adjudicacion.js).
      const adjudicadas = await adjudicadasDe(nota.id, cotizaciones, nota.items);

      // Construir la matriz de comparación
      const cuadro = nota.items.map((item) => {
        const precios = cotizaciones.map((cot) => {
          const cotItem = cot.items.find(
            (ci) => ci.nota_pedido_item_id === item.id
          );
          return {
            cotizacion_id: cot.id,
            proveedor_id: cot.proveedor_id,
            proveedor_nombre: cot.proveedor?.nombre || "",
            precio_unitario: cotItem ? Number(cotItem.precio_unitario) : null,
            cantidad: cotItem?.cantidad != null ? Number(cotItem.cantidad) : null,
            total: cotItem ? Number(cotItem.total) : null,
            precio_con_iva: cotItem?.precio_con_iva != null ? Number(cotItem.precio_con_iva) : null,
            total_con_iva: cotItem?.total_con_iva != null ? Number(cotItem.total_con_iva) : null,
            fuente: cot.auto_leida ? "automatica" : "manual",
            adjudicada: adjudicadas.get(Number(item.rubro_id)) === cot.id,
          };
        });

        // Determinar precio mínimo
        const conPrecio = precios.filter((p) => p.precio_unitario !== null);
        const minPrecio =
          conPrecio.length > 0
            ? Math.min(...conPrecio.map((p) => p.precio_unitario))
            : null;

        return {
          item_id: item.id,
          descripcion: item.descripcion,
          cantidad: Number(item.cantidad),
          unidad: item.unidad,
          rubro: item.rubro?.nombre || "",
          precios: precios.map((p) => ({
            ...p,
            es_minimo:
              p.precio_unitario !== null &&
              p.precio_unitario === minPrecio &&
              minPrecio !== null,
          })),
        };
      });

      res.json({
        nota_id: nota.id,
        numero: nota.numero,
        proveedores: cotizaciones.map((c) => ({
          id: c.proveedor_id,
          nombre: c.proveedor?.nombre || "",
        })),
        cuadro,
      });
    } catch (err) {
      console.error("Error generando cuadro comparativo:", err);
      res.status(500).json({ message: "Error al generar cuadro comparativo" });
    }
  }
);

// GET /api/cotizaciones/todas-aprobadas — cuadros de TODAS las notas aprobadas (para vista Compras)
// ⚠️ Debe estar ANTES de /:id
router.get(
  "/todas-aprobadas",
  authMiddleware,
  hasRole(["admin", "compras"]),
  async (req, res) => {
    try {
      const whereNota = { estado: "aprobada" };
      if (req.query.obra_id) whereNota.obra_id = req.query.obra_id;

      const notasAprobadas = await NotaPedido.findAll({
        where: whereNota,
        include: [
          { model: Obra, as: "obra", attributes: ["id", "nombre"] },
          {
            model: NotaPedidoItem,
            as: "items",
            include: [{ model: Rubro, as: "rubro" }],
          },
        ],
        order: [["createdAt", "DESC"]],
      });

      const resultado = [];

      for (const nota of notasAprobadas) {
        const todas = await Cotizacion.findAll({
          where: { nota_pedido_id: nota.id },
          include: [
            { model: Proveedor, as: "proveedor" },
            { model: CotizacionItem, as: "items" },
          ],
          order: [["id", "ASC"]],
        });
        // Las pendientes son el pedido que todavía no contestaron: no tienen
        // precios, van aparte (utils/pedidoCotizacion.js).
        const cotizaciones = todas.filter((c) => c.estado !== "pendiente");
        const esperando = todas.filter((c) => c.estado === "pendiente").map((c) => c.proveedor?.nombre || "").filter(Boolean);
        const adjudicadas = await adjudicadasDe(nota.id, cotizaciones, nota.items);

        // Agrupar ítems por rubro
        const rubroMap = {};
        for (const item of nota.items) {
          const rubroId = item.rubro_id;
          const rubroNombre = item.rubro?.nombre || "Sin rubro";
          if (!rubroMap[rubroId]) {
            rubroMap[rubroId] = { rubro_id: rubroId, rubro_nombre: rubroNombre, items: [], proveedores: [] };
          }
          rubroMap[rubroId].items.push(item);
        }

        // Para cada rubro, armar cuadro con proveedores que cotizaron ítems de ese rubro
        const rubros = Object.values(rubroMap).map((rubro) => {
          const cuadroItems = rubro.items.map((item) => {
            const precios = cotizaciones.map((cot) => {
              const cotItem = cot.items.find((ci) => ci.nota_pedido_item_id === item.id);
              return {
                cotizacion_id: cot.id,
                proveedor_id: cot.proveedor_id,
                proveedor_nombre: cot.proveedor?.nombre || "",
                precio_unitario: cotItem ? Number(cotItem.precio_unitario) : null,
                cantidad: cotItem?.cantidad != null ? Number(cotItem.cantidad) : null,
                total: cotItem ? Number(cotItem.total) : null,
                precio_con_iva: cotItem?.precio_con_iva != null ? Number(cotItem.precio_con_iva) : null,
                total_con_iva: cotItem?.total_con_iva != null ? Number(cotItem.total_con_iva) : null,
                fuente: cot.auto_leida ? "automatica" : "manual",
                adjudicado: adjudicadas.get(Number(rubro.rubro_id)) === cot.id,
              };
            });

            const conPrecio = precios.filter((p) => p.precio_unitario !== null);
            const minPrecio = conPrecio.length > 0 ? Math.min(...conPrecio.map((p) => p.precio_unitario)) : null;

            return {
              item_id: item.id,
              descripcion: item.descripcion,
              cantidad: Number(item.cantidad),
              unidad: item.unidad,
              precios: precios.map((p) => ({
                ...p,
                es_minimo: p.precio_unitario !== null && p.precio_unitario === minPrecio && minPrecio !== null,
              })),
            };
          });

          // Proveedores únicos que tienen al menos 1 precio para ítems de este rubro
          const proveedoresRubro = cotizaciones.filter((cot) =>
            rubro.items.some((item) =>
              cot.items.some((ci) => ci.nota_pedido_item_id === item.id && ci.precio_unitario !== null)
            )
          ).map((cot) => ({ id: cot.proveedor_id, nombre: cot.proveedor?.nombre || "", adjudicado: adjudicadas.get(Number(rubro.rubro_id)) === cot.id }));

          return {
            ...rubro,
            items: cuadroItems,
            proveedores: proveedoresRubro,
          };
        });

        resultado.push({
          nota_id: nota.id,
          nota_numero: nota.numero,
          nota_obra: nota.obra_id,
          nota_obra_nombre: nota.obra?.nombre || "",
          rubros,
          total_cotizaciones: cotizaciones.length,
          esperando,
        });
      }

      res.json(resultado);
    } catch (err) {
      console.error("Error generando cuadros comparativos:", err);
      res.status(500).json({ message: "Error al generar cuadros comparativos" });
    }
  }
);

// GET /api/cotizaciones/:id — detalle de una cotizacion
router.get(
  "/:id",
  authMiddleware,
  hasRole(["admin", "compras", "control_gestion"]),
  async (req, res) => {
    try {
      const cot = await Cotizacion.findByPk(req.params.id, {
        include: [
          { model: Proveedor, as: "proveedor" },
          {
            model: CotizacionItem,
            as: "items",
            include: [
              {
                model: NotaPedidoItem,
                as: "notaPedidoItem",
                include: [{ model: Rubro, as: "rubro" }],
              },
            ],
          },
        ],
      });
      if (!cot) return res.status(404).json({ message: "Cotizacion no encontrada" });
      res.json(cot);
    } catch (err) {
      res.status(500).json({ message: "Error al obtener cotizacion" });
    }
  }
);

// POST /api/cotizaciones/nota/:notaId — los precios de un proveedor
// Body: { proveedor_id, fecha, observaciones, items: [{nota_pedido_item_id, precio_unitario, total}] }
// Si el proveedor ya tiene cotización en la nota (la pendiente que dejó el
// pedido, o una con precios), se completa esa: cada precio reemplaza al de su
// renglón y los demás quedan. Contesta 201 si la crea y 200 si la completa.
router.post(
  "/nota/:notaId",
  authMiddleware,
  hasRole(["admin", "compras"]),
  async (req, res) => {
    try {
      const { proveedor_id, fecha, observaciones, items = [] } = req.body;
      if (!proveedor_id)
        return res.status(400).json({ message: "proveedor_id es requerido" });

      const r = await sequelize.transaction(async (t) => {
        const nota = await notaAprobada(req.params.notaId, t);
        await proveedorExistente(proveedor_id, t);
        await verificarRenglones(nota.id, items, t);
        let cot = await Cotizacion.findOne({ where: { nota_pedido_id: nota.id, proveedor_id }, transaction: t });
        const actualizada = !!cot;
        if (!cot) {
          cot = await Cotizacion.create({
            nota_pedido_id: nota.id, proveedor_id, fecha: fecha || hoyArgentina(),
            observaciones: observaciones || null, estado: "recibida",
          }, { transaction: t });
        }
        const guardados = await guardarPrecios(cot, items, { transaction: t });
        if (actualizada) {
          await cot.update({
            ...(fecha ? { fecha } : {}),
            observaciones: juntarObservaciones(cot.observaciones, observaciones),
            ...(cot.estado === "pendiente" && guardados ? { estado: "recibida" } : {}),
          }, { transaction: t });
        }
        return { id: cot.id, actualizada };
      });

      const result = await Cotizacion.findByPk(r.id, conProveedorEItems);
      res.status(r.actualizada ? 200 : 201).json({ ...result.toJSON(), actualizada: r.actualizada });
    } catch (err) {
      responder(res, err, "Error al guardar la cotización");
    }
  }
);

// PUT /api/cotizaciones/:id — corregir una cotización (los precios que se
// mandan reemplazan a todos los que tenía). Solo lo que es de la cotización:
// fecha, observaciones, IVA y proveedor; ni la nota ni el estado.
router.put(
  "/:id",
  authMiddleware,
  hasRole(["admin", "compras"]),
  async (req, res) => {
    try {
      const id = await sequelize.transaction(async (t) => {
        const cot = await Cotizacion.findByPk(req.params.id, { transaction: t });
        if (!cot) throw new ErrorDePedido(404, "Cotizacion no encontrada");
        const cambios = {};
        for (const k of CAMPOS_COTIZACION) if (req.body[k] !== undefined) cambios[k] = req.body[k];
        if (!vacio(req.body.proveedor_id) && Number(req.body.proveedor_id) !== cot.proveedor_id) {
          await proveedorExistente(req.body.proveedor_id, t);
          const otra = await Cotizacion.findOne({
            where: { nota_pedido_id: cot.nota_pedido_id, proveedor_id: req.body.proveedor_id, id: { [Op.ne]: cot.id } }, transaction: t,
          });
          if (otra) throw new ErrorDePedido(409, "Ese proveedor ya tiene una cotización en esta nota: corregí esa.");
          cambios.proveedor_id = Number(req.body.proveedor_id);
        }
        if (Array.isArray(req.body.items)) {
          await verificarRenglones(cot.nota_pedido_id, req.body.items, t);
          const guardados = await guardarPrecios(cot, req.body.items, { reemplazar: true, transaction: t });
          if (guardados && cot.estado === "pendiente") cambios.estado = "recibida";
        }
        await cot.update(cambios, { transaction: t });
        return cot.id;
      });
      res.json(await Cotizacion.findByPk(id, conProveedorEItems));
    } catch (err) {
      responder(res, err, "Error al actualizar cotizacion");
    }
  }
);

// DELETE /api/cotizaciones/:id — eliminar cotizacion, sus items y lo que tenía adjudicado
router.delete(
  "/:id",
  authMiddleware,
  hasRole(["admin", "compras"]),
  async (req, res) => {
    try {
      await sequelize.transaction(async (t) => {
        const cot = await Cotizacion.findByPk(req.params.id, { transaction: t });
        if (!cot) throw new ErrorDePedido(404, "Cotizacion no encontrada");
        await Adjudicacion.destroy({ where: { cotizacion_id: cot.id }, transaction: t });
        await CotizacionItem.destroy({ where: { cotizacion_id: cot.id }, transaction: t });
        await cot.destroy({ transaction: t });
        await recalcularEstados(cot.nota_pedido_id, { transaction: t });
      });
      res.json({ message: "Cotizacion eliminada" });
    } catch (err) {
      responder(res, err, "Error al eliminar cotizacion");
    }
  }
);

// PUT /api/cotizaciones/:id/adjudicar — { rubro_id? }
// A este proveedor se le compra ese rubro de la nota; sin rubro, todos los
// rubros en que cotizó algo. Cada rubro tiene su adjudicación
// (models/Adjudicacion.js): antes había una sola por nota y adjudicar el
// segundo rubro le sacaba la adjudicación al primero.
router.put(
  "/:id/adjudicar",
  authMiddleware,
  hasRole(["admin", "compras"]),
  async (req, res) => {
    try {
      const message = await sequelize.transaction(async (t) => {
        const cot = await Cotizacion.findByPk(req.params.id, {
          include: [{ model: CotizacionItem, as: "items" }, { model: Proveedor, as: "proveedor" }], transaction: t,
        });
        if (!cot) throw new ErrorDePedido(404, "Cotizacion no encontrada");
        const nota = await NotaPedido.findByPk(cot.nota_pedido_id, {
          include: [{ model: NotaPedidoItem, as: "items", include: [{ model: Rubro, as: "rubro" }] }], transaction: t,
        });
        if (nota?.estado !== "aprobada") throw new ErrorDePedido(400, "Solo se adjudican cotizaciones de notas aprobadas.");

        const rubroDe = new Map(nota.items.map((i) => [i.id, Number(i.rubro_id)]));
        const nombreRubro = new Map(nota.items.map((i) => [Number(i.rubro_id), i.rubro?.nombre || "Sin rubro"]));
        const cotizados = new Set(cot.items.map((ci) => rubroDe.get(ci.nota_pedido_item_id)).filter(Boolean));
        const proveedor = cot.proveedor?.nombre || "Ese proveedor";
        let rubros;
        if (!vacio(req.body?.rubro_id)) {
          const r = Number(req.body.rubro_id);
          if (!nombreRubro.has(r)) throw new ErrorDePedido(400, "Ese rubro no es de esta nota.");
          if (!cotizados.has(r)) throw new ErrorDePedido(400, `${proveedor} no cotizó nada de ${nombreRubro.get(r)}.`);
          rubros = [r];
        } else {
          if (!cotizados.size) throw new ErrorDePedido(400, `${proveedor} no tiene precios cargados: no hay qué adjudicarle.`);
          rubros = [...cotizados];
        }

        // Una nota adjudicada antes de que existiera la adjudicación por rubro
        // pasa primero a filas, para no perder lo que ya estaba.
        if (!(await Adjudicacion.count({ where: { nota_pedido_id: nota.id }, transaction: t }))) {
          const todas = await Cotizacion.findAll({ where: { nota_pedido_id: nota.id }, include: [{ model: CotizacionItem, as: "items" }], transaction: t });
          for (const [rubro_id, cotizacion_id] of await adjudicadasDe(nota.id, todas, nota.items, { transaction: t })) {
            await Adjudicacion.create({ nota_pedido_id: nota.id, rubro_id, cotizacion_id }, { transaction: t });
          }
        }
        for (const rubro_id of rubros) {
          const ya = await Adjudicacion.findOne({ where: { nota_pedido_id: nota.id, rubro_id }, transaction: t });
          if (ya) await ya.update({ cotizacion_id: cot.id, adjudicado_por_id: req.user.id }, { transaction: t });
          else await Adjudicacion.create({ nota_pedido_id: nota.id, rubro_id, cotizacion_id: cot.id, adjudicado_por_id: req.user.id }, { transaction: t });
        }
        await recalcularEstados(nota.id, { transaction: t });
        return `${rubros.map((r) => nombreRubro.get(r)).join(", ")}: adjudicado a ${cot.proveedor?.nombre || "el proveedor"}.`;
      });
      res.json({ ok: true, message });
    } catch (err) {
      responder(res, err, "Error al adjudicar cotización");
    }
  }
);

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/cotizaciones/nota/:notaId/importar-archivo
// Recibe uno o más archivos del proveedor, los parsea y retorna un preview
// unificado SIN guardar en DB. Todos los archivos representan UN solo presupuesto.
// ─────────────────────────────────────────────────────────────────────────────
router.post(
  "/nota/:notaId/importar-archivo",
  authMiddleware,
  hasRole(["admin", "compras"]),
  uploadArray("archivos", 10),
  async (req, res) => {
    try {
      if (!req.files || req.files.length === 0)
        return res.status(400).json({ message: "No se recibió ningún archivo." });

      console.log(`[importar-archivo] Archivos recibidos: ${req.files.length}`, req.files.map(f => `${f.originalname} (${f.mimetype}, ${f.size}B)`));

      const nota = await NotaPedido.findByPk(req.params.notaId, {
        include: [{ model: NotaPedidoItem, as: "items", include: [{ model: Rubro, as: "rubro" }] }],
      });
      if (!nota) return res.status(404).json({ message: "Nota no encontrada" });
      if (nota.estado !== "aprobada") {
        return res.status(400).json({ message: "Solo se puede importar para notas aprobadas." });
      }

      // Convertir a objetos planos para evitar problemas con instancias Sequelize
      const notaItemsPlain = nota.items.map((i) => ({
        id: i.id,
        descripcion: i.descripcion,
        cantidad: Number(i.cantidad),
        unidad: i.unidad,
      }));

      // Parsear todos los archivos juntos (imágenes/PDFs en una sola llamada Claude)
      const resultado = await parsearMultiplesArchivos(
        req.files.map((f) => ({ buffer: f.buffer, mimetype: f.mimetype })),
        notaItemsPlain
      );

      if (resultado.error) {
        return res.status(422).json({ message: resultado.error });
      }

      res.json({
        proveedor_id: req.body.proveedor_id,
        tiene_iva: resultado.tiene_iva,
        formato: resultado.formato,
        porcentaje_iva: 21,
        archivos_procesados: req.files.length,
        items_mapeados: resultado.items_mapeados,
        items_no_mapeados: resultado.items_no_mapeados,
        nota_items: notaItemsPlain,
      });
    } catch (err) {
      console.error("Error importando archivos:", err.message, err.stack);
      res.status(500).json({ message: mensajeParaPantalla(err, "Error al procesar los archivos.") });
    }
  }
);

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/cotizaciones/nota/:notaId/confirmar-importacion
// Guarda la cotización con los ítems confirmados por el usuario
// Body: { proveedor_id, tiene_iva, porcentaje_iva, observaciones, items: [...] }
// ─────────────────────────────────────────────────────────────────────────────
router.post(
  "/nota/:notaId/confirmar-importacion",
  authMiddleware,
  hasRole(["admin", "compras"]),
  async (req, res) => {
    try {
      const { proveedor_id, tiene_iva, porcentaje_iva, observaciones, items = [], items_nuevos = [] } = req.body;
      if (!proveedor_id) return res.status(400).json({ message: "proveedor_id es requerido" });

      const r = await sequelize.transaction(async (t) => {
        const nota = await notaAprobada(req.params.notaId, t);
        const proveedor = await proveedorExistente(proveedor_id, t);
        await verificarRenglones(nota.id, items, t);

        // Los artículos del presupuesto que no estaban en la nota se agregan a
        // la nota, con su rubro. Antes, sin rubro, fallaba a mitad y dejaba la
        // cotización por la mitad; ahora se controla antes de escribir nada.
        const nuevos = (items_nuevos || []).filter((n) => n && String(n.descripcion || "").trim() && !vacio(n.precio_unitario));
        for (const rubroId of new Set(nuevos.map((n) => Number(n.rubro_id)))) {
          if (!rubroId || !(await Rubro.findByPk(rubroId, { transaction: t }))) {
            throw new ErrorDePedido(400, "Falta el rubro de los artículos nuevos del presupuesto: volvé a abrir la carga desde el rubro.");
          }
        }

        // La cotización del proveedor en esta nota: la que ya tenía (la
        // pendiente del pedido, o una con precios) o una nueva.
        let cot = await Cotizacion.findOne({ where: { nota_pedido_id: nota.id, proveedor_id }, transaction: t });
        const actualizada = !!cot;
        const iva = { tiene_iva: !!tiene_iva, porcentaje_iva: porcentaje_iva || 21 };
        if (!cot) {
          cot = await Cotizacion.create({
            nota_pedido_id: nota.id, proveedor_id, fecha: hoyArgentina(), observaciones: observaciones || null, estado: "recibida", ...iva,
          }, { transaction: t });
        } else {
          await cot.update({
            fecha: hoyArgentina(), ...iva, observaciones: juntarObservaciones(cot.observaciones, observaciones),
            ...(cot.estado === "pendiente" ? { estado: "recibida" } : {}),
          }, { transaction: t });
        }
        await guardarPrecios(cot, items, { transaction: t });

        // Los renglones nuevos quedan marcados: la nota ya estaba aprobada y
        // control de gestión no los vio (revisión del 30/11/2026).
        const [a, m, d] = hoyArgentina().split("-");
        const marca = `Agregado por compras el ${d}/${m}/${a} desde el presupuesto de ${proveedor.nombre}: no estaba en la nota aprobada.`;
        for (const nuevo of nuevos) {
          const cant = Number(nuevo.cantidad) || 1;
          const pUnit = Number(nuevo.precio_unitario);
          const notaItem = await NotaPedidoItem.create({
            nota_pedido_id: nota.id,
            rubro_id: Number(nuevo.rubro_id),
            descripcion: String(nuevo.descripcion).trim(),
            cantidad: cant,
            unidad: nuevo.unidad || "un",
            observaciones: marca,
          }, { transaction: t });
          await CotizacionItem.create({
            cotizacion_id: cot.id,
            nota_pedido_item_id: notaItem.id,
            precio_unitario: pUnit,
            total: Math.round(pUnit * cant * 100) / 100,
            precio_con_iva: vacio(nuevo.precio_con_iva) ? null : Number(nuevo.precio_con_iva),
            total_con_iva: vacio(nuevo.precio_con_iva) ? null : Math.round(Number(nuevo.precio_con_iva) * cant * 100) / 100,
            observaciones: nuevo.observaciones || null,
          }, { transaction: t });
        }
        return { id: cot.id, actualizada, renglones_nuevos: nuevos.length };
      });

      const result = await Cotizacion.findByPk(r.id, conProveedorEItems);
      res.status(r.actualizada ? 200 : 201).json({ ...result.toJSON(), actualizada: r.actualizada, renglones_nuevos: r.renglones_nuevos });
    } catch (err) {
      responder(res, err, "Error al guardar la cotización.");
    }
  }
);

export default router;
