import express from "express";
import multer from "multer";
import { Op } from "sequelize";
import NotaPedido from "../models/NotaPedido.js";
import NotaPedidoItem from "../models/NotaPedidoItem.js";
import Obra from "../models/Obra.js";
import Usuario from "../models/Usuario.js";
import Rubro from "../models/Rubro.js";
import Proveedor from "../models/Proveedor.js";
import ProveedorRubro from "../models/ProveedorRubro.js";
import ItemGlosario from "../models/ItemGlosario.js";
import { authMiddleware } from "./auth.js";
import { hasRole } from "../middlewares/authorization.js";
import { sendMail, notifyControlGestion, notifyCompras } from "../utils/mailer.js";
import { sendWhatsApp, sendWhatsAppDocument } from "./whatsapp.js";
import { parsearNotaArchivo, sugerirRubroLocal } from "../utils/parsearNotaExcel.js";
import { generarPdfSolicitud } from "../utils/pdfSolicitud.js";

const upload = multer({ defParamCharset: "utf8", storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const router = express.Router();

function fmtFecha(f) {
  if (!f) return "";
  const d = new Date(f + "T00:00:00");
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

function buildMsgControlGestion(nota) {
  return (
    `📋 *Nueva Nota de Pedido para revisar*\n` +
    `N° ${nota.numero} — ${nota.obra?.nombre || ""}\n` +
    `Fecha: ${fmtFecha(nota.fecha)}\n` +
    `Ítems: ${nota.items?.length || 0}\n` +
    `Ingresá al sistema para aprobar o rechazar.`
  );
}

function buildMsgCompras(nota) {
  return (
    `✅ *Nota de Pedido Aprobada*\n` +
    `N° ${nota.numero} — ${nota.obra?.nombre || ""}\n` +
    `Fecha: ${fmtFecha(nota.fecha)}\n` +
    `Ingresá al sistema para gestionar cotizaciones.`
  );
}

// Saludo según la hora del día
function saludoSegunHora() {
  const h = new Date().getHours();
  if (h < 12) return "Buenos días";
  if (h < 20) return "Buenas tardes";
  return "Buenas noches";
}

// Mensaje de texto que se envía ANTES del PDF de solicitud
function buildMsgSaludoProveedor() {
  return (
    `${saludoSegunHora()}, solicitamos cotización de los siguientes materiales.\n` +
    `Por favor indicar además formas y plazos de pago.`
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Genera el próximo número de nota: NP-AAAA-NNNN
async function generarProximoNumero() {
  const anio = new Date().getFullYear();
  const prefijo = `NP-${anio}-`;
  const ultima = await NotaPedido.findOne({
    where: { numero: { [Op.like]: `${prefijo}%` } },
    order: [["numero", "DESC"]],
  });
  let secuencial = 1;
  if (ultima) {
    const n = parseInt(String(ultima.numero).replace(prefijo, ""), 10);
    if (!isNaN(n)) secuencial = n + 1;
  }
  return `${prefijo}${String(secuencial).padStart(4, "0")}`;
}

// GET /api/notas-pedido/proximo-numero — devuelve el próximo número a asignar

// Solo lo que es del renglón, y la nota es la de la URL: con "...item" al
// final, un nota_pedido_id en el cuerpo pisaba el correcto y un jefe de obra
// podía meter renglones en la nota de otro (auditoría del 19/11/2026).
const CAMPOS_ITEM = ["rubro_id", "descripcion", "cantidad", "unidad", "observaciones"];
const camposDeItem = (item) => Object.fromEntries(CAMPOS_ITEM.filter((k) => item[k] !== undefined).map((k) => [k, item[k]]));

router.get("/proximo-numero", authMiddleware, async (req, res) => {
  try {
    const numero = await generarProximoNumero();
    res.json({ numero });
  } catch (err) {
    console.error("Error generando próximo número:", err);
    res.status(500).json({ message: "Error al generar número" });
  }
});

// GET /api/notas-pedido
// jefe_obra ve solo las suyas; otros ven todas. Filtros: ?obra_id= &estado=
// ─────────────────────────────────────────────────────────────────────────────
router.get("/", authMiddleware, async (req, res) => {
  try {
    const where = {};
    const rol = req.user.rol;
    if (rol === "jefe_obra") where.creado_por_id = req.user.id;
    if (req.query.obra_id) where.obra_id = req.query.obra_id;
    if (req.query.estado) where.estado = req.query.estado;

    const notas = await NotaPedido.findAll({
      where,
      include: [
        { model: Obra, as: "obra", attributes: ["id", "nombre"] },
        { model: Usuario, as: "creadoPor", attributes: ["id", "nombre", "email"] },
      ],
      order: [["createdAt", "DESC"]],
    });
    res.json(notas);
  } catch (err) {
    console.error("Error listando notas de pedido:", err);
    res.status(500).json({ message: "Error al obtener notas de pedido" });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/notas-pedido/:id — detalle con items+rubro
// ─────────────────────────────────────────────────────────────────────────────
router.get("/:id", authMiddleware, async (req, res) => {
  try {
    const nota = await NotaPedido.findByPk(req.params.id, {
      include: [
        { model: Obra, as: "obra", attributes: ["id", "nombre"] },
        { model: Usuario, as: "creadoPor", attributes: ["id", "nombre", "email"] },
        {
          model: NotaPedidoItem,
          as: "items",
          include: [{ model: Rubro, as: "rubro" }],
        },
      ],
    });
    if (!nota) return res.status(404).json({ message: "Nota de pedido no encontrada" });

    // jefe_obra solo puede ver la suya
    if (req.user.rol === "jefe_obra" && nota.creado_por_id !== req.user.id) {
      return res.status(403).json({ error: "Permiso denegado." });
    }
    res.json(nota);
  } catch (err) {
    console.error("Error obteniendo nota de pedido:", err);
    res.status(500).json({ message: "Error al obtener nota de pedido" });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/notas-pedido/parsear-archivo — parsea Excel/PDF/imagen y mapea contra glosario
// multipart/form-data, field: "archivo"
// ─────────────────────────────────────────────────────────────────────────────
router.post(
  "/parsear-archivo",
  authMiddleware,
  hasRole(["admin", "jefe_obra"]),
  upload.single("archivo"),
  async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ message: "No se recibió archivo" });

      const glosarioItems = await ItemGlosario.findAll({
        where: { activo: true },
        include: [{ model: Rubro, as: "rubro", attributes: ["id", "nombre"] }],
      });

      const resultado = await parsearNotaArchivo(req.file.buffer, req.file.mimetype, glosarioItems);

      if (resultado.error) return res.status(422).json({ message: resultado.error });

      // ── Auto-agregar al glosario los ítems no reconocidos ───────────────────
      const items_auto_agregados = [];
      const rubrosCache = await Rubro.findAll();

      for (const item of resultado.items_no_mapeados) {
        const rubroNombre = item.rubro_sugerido || "General";

        // Buscar rubro existente (case-insensitive)
        let rubro = rubrosCache.find(
          (r) => r.nombre.toLowerCase() === rubroNombre.toLowerCase()
        );
        if (!rubro) {
          rubro = await Rubro.create({ nombre: rubroNombre, activo: true });
          rubrosCache.push(rubro);
        }

        // Evitar duplicados en el glosario (coincidencia exacta de nombre)
        let glosarioItem = await ItemGlosario.findOne({
          where: { nombre: item.descripcion_excel },
        });
        if (!glosarioItem) {
          glosarioItem = await ItemGlosario.create({
            nombre: item.descripcion_excel,
            unidad: item.unidad || "un",
            rubro_id: rubro.id,
            activo: true,
          });
        }

        items_auto_agregados.push({
          glosario_id: glosarioItem.id,
          nombre_glosario: glosarioItem.nombre,
          rubro_id: rubro.id,
          rubro_nombre: rubro.nombre,
          unidad: glosarioItem.unidad,
          cantidad: item.cantidad,
          descripcion_excel: item.descripcion_excel,
          confianza: item.confianza,
          auto_agregado: true,
        });
      }

      res.json({
        items_mapeados: resultado.items_mapeados,
        items_no_mapeados: [],          // todos fueron auto-agregados
        items_auto_agregados,
      });
    } catch (err) {
      console.error("Error parseando Excel de nota:", err);
      res.status(500).json({ message: "Error al procesar el archivo" });
    }
  }
);

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/notas-pedido/agregar-glosario-item
// Crea (o devuelve existente) un ítem en el glosario con rubro auto-sugerido.
// Usado cuando el usuario descarta un match incorrecto y quiere agregarlo como nuevo.
// Body: { nombre, unidad?, rubro_sugerido? }
// ─────────────────────────────────────────────────────────────────────────────
router.post(
  "/agregar-glosario-item",
  authMiddleware,
  hasRole(["admin", "jefe_obra"]),
  async (req, res) => {
    try {
      const { nombre, unidad, rubro_sugerido } = req.body;
      if (!nombre) return res.status(400).json({ message: "nombre es requerido" });

      const rubroNombre = rubro_sugerido || sugerirRubroLocal(nombre);

      // Encontrar o crear rubro
      let rubro = await Rubro.findOne({
        where: Rubro.sequelize.where(
          Rubro.sequelize.fn("LOWER", Rubro.sequelize.col("nombre")),
          rubroNombre.toLowerCase()
        ),
      });
      if (!rubro) {
        rubro = await Rubro.create({ nombre: rubroNombre, activo: true });
      }

      // Encontrar o crear ítem en glosario
      let glosarioItem = await ItemGlosario.findOne({ where: { nombre } });
      if (!glosarioItem) {
        glosarioItem = await ItemGlosario.create({
          nombre,
          unidad: unidad || "un",
          rubro_id: rubro.id,
          activo: true,
        });
      }

      res.json({
        glosario_id: glosarioItem.id,
        nombre_glosario: glosarioItem.nombre,
        rubro_id: rubro.id,
        rubro_nombre: rubro.nombre,
        unidad: glosarioItem.unidad,
      });
    } catch (err) {
      console.error("Error agregando ítem al glosario:", err);
      res.status(500).json({ message: "Error al agregar ítem al glosario" });
    }
  }
);

// POST /api/notas-pedido — crear nota (jefe_obra, admin)
// Body: { numero, fecha, obra_id, items: [{rubro_id, descripcion, cantidad, unidad, observaciones}] }
// ─────────────────────────────────────────────────────────────────────────────
router.post(
  "/",
  authMiddleware,
  hasRole(["admin", "jefe_obra"]),
  async (req, res) => {
    try {
      const { numero, fecha, obra_id, items = [] } = req.body;
      if (!fecha || !obra_id) {
        return res
          .status(400)
          .json({ message: "fecha y obra_id son requeridos" });
      }

      // La obra tiene que existir en Compras y estar abierta: a una cerrada no se
      // le piden materiales (se reabre desde Obras si hace falta).
      const obra = await Obra.findByPk(obra_id);
      if (!obra) return res.status(400).json({ message: "Esa obra no existe. Dala de alta en Obras." });
      if (!obra.activa) return res.status(400).json({ message: `La obra "${obra.nombre}" está cerrada: no se le pueden pedir materiales. Si sigue, reabrila desde Obras.` });

      // Generar número automático y realista: NP-AAAA-NNNN
      const numeroFinal = numero || (await generarProximoNumero());

      const nota = await NotaPedido.create({
        numero: numeroFinal,
        fecha,
        obra_id,
        estado: "borrador",
        creado_por_id: req.user.id,
      });

      for (const item of items) {
        if (item.rubro_id && item.descripcion && item.cantidad && item.unidad) {
          await NotaPedidoItem.create({ ...camposDeItem(item), nota_pedido_id: nota.id });
        }
      }

      const result = await NotaPedido.findByPk(nota.id, {
        include: [
          { model: Obra, as: "obra", attributes: ["id", "nombre"] },
          {
            model: NotaPedidoItem,
            as: "items",
            include: [{ model: Rubro, as: "rubro" }],
          },
        ],
      });
      res.status(201).json(result);
    } catch (err) {
      console.error("Error creando nota de pedido:", err);
      res.status(500).json({ message: "Error al crear nota de pedido" });
    }
  }
);

// ─────────────────────────────────────────────────────────────────────────────
// PUT /api/notas-pedido/:id — editar cabecera + items
// jefe_obra: solo si estado=borrador y es suya
// control_gestion: solo si estado=pendiente_gestion
// admin: siempre
// Body: { numero, fecha, obra_id, notas_gestion, items: [...] }
// ─────────────────────────────────────────────────────────────────────────────
router.put("/:id", authMiddleware, async (req, res) => {
  try {
    const nota = await NotaPedido.findByPk(req.params.id);
    if (!nota) return res.status(404).json({ message: "Nota de pedido no encontrada" });

    const rol = req.user.rol;

    if (rol === "jefe_obra") {
      if (nota.creado_por_id !== req.user.id)
        return res.status(403).json({ error: "Permiso denegado." });
      if (nota.estado !== "borrador")
        return res
          .status(400)
          .json({ message: "Solo se puede editar en estado borrador." });
    } else if (rol === "control_gestion") {
      if (nota.estado !== "pendiente_gestion")
        return res
          .status(400)
          .json({ message: "Solo se puede editar en estado pendiente_gestion." });
    } else if (rol !== "admin") {
      return res.status(403).json({ error: "Permiso denegado." });
    }

    const { items, ...datos } = req.body;
    const camposPermitidos = ["numero", "fecha", "obra_id", "notas_gestion"];
    const update = {};
    for (const campo of camposPermitidos) {
      if (datos[campo] !== undefined) update[campo] = datos[campo];
    }
    await nota.update(update);

    if (Array.isArray(items)) {
      await NotaPedidoItem.destroy({ where: { nota_pedido_id: nota.id } });
      for (const item of items) {
        if (item.rubro_id && item.descripcion && item.cantidad && item.unidad) {
          await NotaPedidoItem.create({ ...camposDeItem(item), nota_pedido_id: nota.id });
        }
      }
    }

    const result = await NotaPedido.findByPk(nota.id, {
      include: [
        { model: Obra, as: "obra", attributes: ["id", "nombre"] },
        {
          model: NotaPedidoItem,
          as: "items",
          include: [{ model: Rubro, as: "rubro" }],
        },
      ],
    });
    res.json(result);
  } catch (err) {
    console.error("Error editando nota de pedido:", err);
    res.status(500).json({ message: "Error al actualizar nota de pedido" });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PUT /api/notas-pedido/:id/enviar
// borrador → pendiente_gestion + WA + email a Control de Gestión
// ─────────────────────────────────────────────────────────────────────────────
router.put(
  "/:id/enviar",
  authMiddleware,
  hasRole(["admin", "jefe_obra"]),
  async (req, res) => {
    try {
      const nota = await NotaPedido.findByPk(req.params.id, {
        include: [
          { model: Obra, as: "obra", attributes: ["id", "nombre"] },
          {
            model: NotaPedidoItem,
            as: "items",
            include: [{ model: Rubro, as: "rubro" }],
          },
          { model: Usuario, as: "creadoPor", attributes: ["id", "nombre", "email"] },
        ],
      });
      if (!nota) return res.status(404).json({ message: "Nota de pedido no encontrada" });
      if (nota.estado !== "borrador") {
        return res
          .status(400)
          .json({ message: "Solo se puede enviar desde estado borrador." });
      }
      if (!nota.items || nota.items.length === 0) {
        return res
          .status(400)
          .json({ message: "La nota debe tener al menos un ítem." });
      }
      if (req.user.rol === "jefe_obra" && nota.creado_por_id !== req.user.id) {
        return res.status(403).json({ error: "Permiso denegado." });
      }

      await nota.update({ estado: "pendiente_gestion" });

      // WhatsApp a Control de Gestión
      const waCG = process.env.WHATSAPP_CONTROL_GESTION;
      if (waCG) await sendWhatsApp(waCG, buildMsgControlGestion(nota));

      // Email a Control de Gestión
      const emailCG = process.env.EMAIL_CONTROL_GESTION;
      if (emailCG) {
        await sendMail(
          emailCG,
          `Nueva Nota de Pedido N° ${nota.numero} — ${nota.obra?.nombre || ""}`,
          notifyControlGestion(nota)
        );
      }

      res.json({ ok: true, message: "Nota enviada a Control de Gestión", nota });
    } catch (err) {
      console.error("Error enviando nota de pedido:", err);
      res.status(500).json({ message: "Error al enviar nota de pedido" });
    }
  }
);

// ─────────────────────────────────────────────────────────────────────────────
// PUT /api/notas-pedido/:id/aprobar
// pendiente_gestion → aprobada + WA+email a Compras + WA a proveedores por rubro
// ─────────────────────────────────────────────────────────────────────────────
router.put(
  "/:id/aprobar",
  authMiddleware,
  hasRole(["admin", "control_gestion"]),
  async (req, res) => {
    try {
      const nota = await NotaPedido.findByPk(req.params.id, {
        include: [
          { model: Obra, as: "obra", attributes: ["id", "nombre"] },
          {
            model: NotaPedidoItem,
            as: "items",
            include: [{ model: Rubro, as: "rubro" }],
          },
        ],
      });
      if (!nota) return res.status(404).json({ message: "Nota de pedido no encontrada" });
      if (nota.estado !== "pendiente_gestion") {
        return res
          .status(400)
          .json({ message: "Solo se puede aprobar desde estado pendiente_gestion." });
      }

      const { notas_gestion } = req.body;
      await nota.update({
        estado: "aprobada",
        notas_gestion: notas_gestion ?? nota.notas_gestion,
      });

      // WA + email a Compras
      const waCompras = process.env.WHATSAPP_COMPRAS;
      if (waCompras) await sendWhatsApp(waCompras, buildMsgCompras(nota));

      const emailCompras = process.env.EMAIL_COMPRAS;
      if (emailCompras) {
        await sendMail(
          emailCompras,
          `Nota de Pedido Aprobada N° ${nota.numero} — ${nota.obra?.nombre || ""}`,
          notifyCompras(nota)
        );
      }

      // WA automático a proveedores agrupados por rubro
      const rubroIds = [...new Set(nota.items.map((i) => i.rubro_id))];
      for (const rubroId of rubroIds) {
        const itemsDeRubro = nota.items.filter((i) => i.rubro_id === rubroId);
        const rubroNombre = itemsDeRubro[0]?.rubro?.nombre || "Sin rubro";

        const proveedorRubros = await ProveedorRubro.findAll({
          where: { rubro_id: rubroId },
          include: [
            {
              model: Proveedor,
              as: "proveedor",
              where: { activo: true },
            },
          ],
        });

        // Generar el PDF de la solicitud una vez por rubro
        const pdfBuffer = await generarPdfSolicitud(nota, rubroNombre, itemsDeRubro);
        const base64Pdf = pdfBuffer.toString("base64");
        const filename = `Solicitud_Cotizacion_N${nota.numero}_${rubroNombre}.pdf`.replace(/[^\w.\-]+/g, "_");
        for (const pr of proveedorRubros) {
          const prov = pr.proveedor;
          if (!prov.telefono) continue;
          // 1) mensaje de saludo + pedido de cotización
          await sendWhatsApp(prov.telefono, buildMsgSaludoProveedor());
          // 2) el PDF con el detalle de materiales
          await sendWhatsAppDocument(prov.telefono, base64Pdf, filename, "");
        }
      }

      res.json({ ok: true, message: "Nota aprobada y notificaciones enviadas", nota });
    } catch (err) {
      console.error("Error aprobando nota de pedido:", err);
      res.status(500).json({ message: "Error al aprobar nota de pedido" });
    }
  }
);

// ─────────────────────────────────────────────────────────────────────────────
// PUT /api/notas-pedido/:id/rechazar
// pendiente_gestion → rechazada
// Body: { motivo_rechazo }
// ─────────────────────────────────────────────────────────────────────────────
router.put(
  "/:id/rechazar",
  authMiddleware,
  hasRole(["admin", "control_gestion"]),
  async (req, res) => {
    try {
      const nota = await NotaPedido.findByPk(req.params.id);
      if (!nota) return res.status(404).json({ message: "Nota de pedido no encontrada" });
      if (nota.estado !== "pendiente_gestion") {
        return res
          .status(400)
          .json({ message: "Solo se puede rechazar desde estado pendiente_gestion." });
      }

      const { motivo_rechazo } = req.body;
      await nota.update({ estado: "rechazada", motivo_rechazo: motivo_rechazo || null });

      res.json({ ok: true, message: "Nota rechazada", nota });
    } catch (err) {
      console.error("Error rechazando nota de pedido:", err);
      res.status(500).json({ message: "Error al rechazar nota de pedido" });
    }
  }
);

export default router;
