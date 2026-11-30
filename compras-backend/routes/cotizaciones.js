import express from "express";
import multer from "multer";
import { Op } from "sequelize";
import Cotizacion from "../models/Cotizacion.js";
import CotizacionItem from "../models/CotizacionItem.js";
import NotaPedido from "../models/NotaPedido.js";
import NotaPedidoItem from "../models/NotaPedidoItem.js";
import Proveedor from "../models/Proveedor.js";
import Rubro from "../models/Rubro.js";
import Obra from "../models/Obra.js";
import { authMiddleware } from "./auth.js";
import { hasRole } from "../middlewares/authorization.js";
import { parsearMultiplesArchivos } from "../utils/parsearPresupuesto.js";
import { hoyArgentina } from "../utils/fechas.js";
import { mensajeParaPantalla } from "../utils/mensajeDeError.js";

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
      });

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
            adjudicada: cot.estado === "adjudicada",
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
        const cotizaciones = await Cotizacion.findAll({
          where: { nota_pedido_id: nota.id },
          include: [
            { model: Proveedor, as: "proveedor" },
            { model: CotizacionItem, as: "items" },
          ],
        });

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
                adjudicado: cot.estado === "adjudicada",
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
          ).map((cot) => ({ id: cot.proveedor_id, nombre: cot.proveedor?.nombre || "", adjudicado: cot.estado === "adjudicada" }));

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

// POST /api/cotizaciones/nota/:notaId — crear cotizacion con items
// Body: { proveedor_id, fecha, observaciones, items: [{nota_pedido_item_id, precio_unitario, total}] }
router.post(
  "/nota/:notaId",
  authMiddleware,
  hasRole(["admin", "compras"]),
  async (req, res) => {
    try {
      const { proveedor_id, fecha, observaciones, items = [] } = req.body;
      if (!proveedor_id)
        return res.status(400).json({ message: "proveedor_id es requerido" });

      const nota = await NotaPedido.findByPk(req.params.notaId);
      if (!nota) return res.status(404).json({ message: "Nota no encontrada" });
      if (nota.estado !== "aprobada") {
        return res.status(400).json({
          message: "Solo se pueden cargar cotizaciones para notas aprobadas.",
        });
      }

      const cot = await Cotizacion.create({
        nota_pedido_id: req.params.notaId,
        proveedor_id,
        fecha: fecha || hoyArgentina(),
        observaciones,
        estado: "recibida",
      });

      for (const item of items) {
        if (item.nota_pedido_item_id && item.precio_unitario !== undefined) {
          await CotizacionItem.create({
            cotizacion_id: cot.id,
            nota_pedido_item_id: item.nota_pedido_item_id,
            precio_unitario: item.precio_unitario,
            total: item.total ?? Number(item.precio_unitario),
          });
        }
      }

      const result = await Cotizacion.findByPk(cot.id, {
        include: [
          { model: Proveedor, as: "proveedor" },
          { model: CotizacionItem, as: "items" },
        ],
      });
      res.status(201).json(result);
    } catch (err) {
      console.error("Error creando cotizacion:", err);
      res.status(500).json({ message: "Error al crear cotizacion" });
    }
  }
);

// PUT /api/cotizaciones/:id — actualizar cotizacion (reemplaza items completo)
router.put(
  "/:id",
  authMiddleware,
  hasRole(["admin", "compras"]),
  async (req, res) => {
    try {
      const cot = await Cotizacion.findByPk(req.params.id);
      if (!cot) return res.status(404).json({ message: "Cotizacion no encontrada" });

      const { items, ...datos } = req.body;
      await cot.update(datos);

      if (Array.isArray(items)) {
        await CotizacionItem.destroy({ where: { cotizacion_id: cot.id } });
        for (const item of items) {
          if (item.nota_pedido_item_id && item.precio_unitario !== undefined) {
            await CotizacionItem.create({
              cotizacion_id: cot.id,
              nota_pedido_item_id: item.nota_pedido_item_id,
              precio_unitario: item.precio_unitario,
              total: item.total ?? Number(item.precio_unitario),
            });
          }
        }
      }

      const result = await Cotizacion.findByPk(cot.id, {
        include: [
          { model: Proveedor, as: "proveedor" },
          { model: CotizacionItem, as: "items" },
        ],
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ message: "Error al actualizar cotizacion" });
    }
  }
);

// DELETE /api/cotizaciones/:id — eliminar cotizacion y sus items
router.delete(
  "/:id",
  authMiddleware,
  hasRole(["admin", "compras"]),
  async (req, res) => {
    try {
      const cot = await Cotizacion.findByPk(req.params.id);
      if (!cot) return res.status(404).json({ message: "Cotizacion no encontrada" });
      await CotizacionItem.destroy({ where: { cotizacion_id: cot.id } });
      await cot.destroy();
      res.json({ message: "Cotizacion eliminada" });
    } catch (err) {
      res.status(500).json({ message: "Error al eliminar cotizacion" });
    }
  }
);

// PUT /api/cotizaciones/:id/adjudicar — marcar cotización como adjudicada
router.put(
  "/:id/adjudicar",
  authMiddleware,
  hasRole(["admin", "compras"]),
  async (req, res) => {
    try {
      const cot = await Cotizacion.findByPk(req.params.id);
      if (!cot) return res.status(404).json({ message: "Cotizacion no encontrada" });

      // Desadjudicar otras cotizaciones de la misma nota
      await Cotizacion.update(
        { estado: "recibida" },
        { where: { nota_pedido_id: cot.nota_pedido_id, estado: "adjudicada" } }
      );

      await cot.update({ estado: "adjudicada" });
      res.json({ ok: true, message: "Cotización adjudicada correctamente" });
    } catch (err) {
      console.error("Error adjudicando cotización:", err);
      res.status(500).json({ message: "Error al adjudicar cotización" });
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

      const nota = await NotaPedido.findByPk(req.params.notaId);
      if (!nota) return res.status(404).json({ message: "Nota no encontrada" });
      if (nota.estado !== "aprobada") {
        return res.status(400).json({ message: "Solo se puede importar para notas aprobadas." });
      }

      const cot = await Cotizacion.create({
        nota_pedido_id: req.params.notaId,
        proveedor_id,
        fecha: hoyArgentina(),
        observaciones: observaciones || null,
        estado: "recibida",
        tiene_iva: !!tiene_iva,
        porcentaje_iva: porcentaje_iva || 21,
      });

      // Ítems mapeados a ítems existentes de la nota
      console.log(`[confirmar] ${items.length} items. Primeros 3:`, JSON.stringify(items.slice(0,3).map(i => ({id: i.nota_pedido_item_id, cant: i.cantidad, total: i.total}))));
      for (const item of items) {
        if (!item.nota_pedido_item_id || item.precio_unitario === undefined) continue;
        await CotizacionItem.create({
          cotizacion_id: cot.id,
          nota_pedido_item_id: item.nota_pedido_item_id,
          precio_unitario: Number(item.precio_unitario),
          cantidad: item.cantidad != null ? Number(item.cantidad) : null,
          total: Number(item.total || 0),
          precio_con_iva: item.precio_con_iva != null ? Number(item.precio_con_iva) : null,
          total_con_iva: item.total_con_iva != null ? Number(item.total_con_iva) : null,
          observaciones: item.observaciones || null,
        });
      }

      // Ítems nuevos del proveedor que no existían en la nota → crear NotaPedidoItem + CotizacionItem
      for (const nuevo of items_nuevos) {
        if (!nuevo.descripcion || nuevo.precio_unitario === undefined) continue;
        const cant = Number(nuevo.cantidad) || 1;
        const pUnit = Number(nuevo.precio_unitario);
        const notaItem = await NotaPedidoItem.create({
          nota_pedido_id: req.params.notaId,
          rubro_id: nuevo.rubro_id,
          descripcion: nuevo.descripcion.trim(),
          cantidad: cant,
          unidad: nuevo.unidad || "un",
          observaciones: null,
        });
        await CotizacionItem.create({
          cotizacion_id: cot.id,
          nota_pedido_item_id: notaItem.id,
          precio_unitario: pUnit,
          total: Math.round(pUnit * cant * 100) / 100,
          precio_con_iva: nuevo.precio_con_iva != null ? Number(nuevo.precio_con_iva) : null,
          total_con_iva: nuevo.precio_con_iva != null ? Math.round(Number(nuevo.precio_con_iva) * cant * 100) / 100 : null,
          observaciones: nuevo.observaciones || null,
        });
      }

      const result = await Cotizacion.findByPk(cot.id, {
        include: [{ model: Proveedor, as: "proveedor" }, { model: CotizacionItem, as: "items" }],
      });
      res.status(201).json(result);
    } catch (err) {
      console.error("Error confirmando importación:", err);
      res.status(500).json({ message: "Error al guardar la cotización." });
    }
  }
);

export default router;
