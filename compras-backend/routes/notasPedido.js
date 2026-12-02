import express from "express";
import multer from "multer";
import { Op } from "sequelize";
import NotaPedido from "../models/NotaPedido.js";
import NotaPedidoItem from "../models/NotaPedidoItem.js";
import Obra from "../models/Obra.js";
import Usuario from "../models/Usuario.js";
import Rubro from "../models/Rubro.js";
import ItemGlosario from "../models/ItemGlosario.js";
import Cotizacion from "../models/Cotizacion.js";
import { sequelize } from "../database.js";
import { authMiddleware } from "./auth.js";
import { hasRole } from "../middlewares/authorization.js";
import { sendMail, notifyControlGestion, notifyCompras } from "../utils/mailer.js";
import { sendWhatsApp } from "./whatsapp.js";
import { parsearNotaArchivo, sugerirRubroLocal } from "../utils/parsearNotaExcel.js";
import { rubrosConProveedores, prepararCotizaciones, mandarPedidos, textoDelPedido } from "../utils/pedidoCotizacion.js";
import { hoyArgentina } from "../utils/fechas.js";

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

// ─────────────────────────────────────────────────────────────────────────────
// El próximo número de nota: NP-AAAA-NNNN, con el año de Argentina (en Render el
// servidor está en UTC: el 31/12 a la noche ya era el año siguiente). El mayor
// se busca leyendo los números, no ordenando el texto: "NP-2027-10000" va
// antes que "NP-2027-9999" como texto.
async function generarProximoNumero(transaction) {
  const prefijo = `NP-${hoyArgentina().slice(0, 4)}-`;
  const filas = await NotaPedido.findAll({
    where: { numero: { [Op.like]: `${prefijo}%` } }, attributes: ["numero"], raw: true, transaction,
  });
  const mayor = filas.reduce((m, f) => Math.max(m, parseInt(String(f.numero).slice(prefijo.length), 10) || 0), 0);
  return `${prefijo}${String(mayor + 1).padStart(4, "0")}`;
}

const esRepetido = (err) => err?.name === "SequelizeUniqueConstraintError";

// La nota con lo que necesitan la aprobación y el pedido de cotización.
const conRenglones = [
  { model: Obra, as: "obra", attributes: ["id", "nombre"] },
  { model: NotaPedidoItem, as: "items", include: [{ model: Rubro, as: "rubro" }] },
];

// GET /api/notas-pedido/proximo-numero — el que tendría si se guardara ahora.
// Es solo para mostrar: el número de verdad se asigna al guardar (si otro guardó
// antes, le toca el siguiente).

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
      // El número que manda la pantalla no se usa: lo pidió al abrir el
      // formulario, y si otro guardó una nota mientras tanto, era el mismo.
      const { fecha, obra_id, items = [] } = req.body;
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

      // El número se asigna al guardar, con la nota y sus renglones juntos: si
      // otro guardó una al mismo tiempo y le tocó el mismo, el índice único lo
      // frena y se prueba con el siguiente.
      let nota = null;
      for (let intento = 1; !nota; intento++) {
        try {
          nota = await sequelize.transaction(async (t) => {
            const n = await NotaPedido.create({
              numero: await generarProximoNumero(t),
              fecha,
              obra_id,
              estado: "borrador",
              creado_por_id: req.user.id,
            }, { transaction: t });
            for (const item of items) {
              if (item.rubro_id && item.descripcion && item.cantidad && item.unidad) {
                await NotaPedidoItem.create({ ...camposDeItem(item), nota_pedido_id: n.id }, { transaction: t });
              }
            }
            return n;
          });
        } catch (err) {
          if (!esRepetido(err) || intento >= 5) throw err;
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
    const update = {};
    for (const campo of ["fecha", "notas_gestion"]) {
      if (datos[campo] !== undefined) update[campo] = datos[campo];
    }
    // El número lo cambia solo el administrador (corregir uno), y sin repetir
    // otro: la pantalla de edición lo manda siempre, igual al que tenía.
    if (datos.numero !== undefined && String(datos.numero).trim() !== nota.numero) {
      if (rol !== "admin") return res.status(403).json({ message: "El número de la nota lo corrige solo un administrador." });
      const numero = String(datos.numero).trim();
      if (!numero) return res.status(400).json({ message: "Falta el número de la nota." });
      const otra = await NotaPedido.findOne({ where: { numero, id: { [Op.ne]: nota.id } } });
      if (otra) return res.status(409).json({ message: `El número ${numero} ya lo tiene otra nota.` });
      update.numero = numero;
    }
    // Pasarla a otra obra, con los mismos controles que al crearla: que exista
    // y esté abierta. Antes se podía mandar a una cerrada o a una que no existe.
    if (datos.obra_id !== undefined && Number(datos.obra_id) !== Number(nota.obra_id)) {
      const obra = await Obra.findByPk(datos.obra_id);
      if (!obra) return res.status(400).json({ message: "Esa obra no existe. Dala de alta en Obras." });
      if (!obra.activa) return res.status(400).json({ message: `La obra "${obra.nombre}" está cerrada: no se le pueden pedir materiales.` });
      update.obra_id = obra.id;
    }

    // La cabecera y los renglones juntos: antes se borraban los renglones y,
    // si fallaba uno al volver a crearlos, la nota quedaba sin la mitad.
    await sequelize.transaction(async (t) => {
      await nota.update(update, { transaction: t });
      if (Array.isArray(items)) {
        await NotaPedidoItem.destroy({ where: { nota_pedido_id: nota.id }, transaction: t });
        for (const item of items) {
          if (item.rubro_id && item.descripcion && item.cantidad && item.unidad) {
            await NotaPedidoItem.create({ ...camposDeItem(item), nota_pedido_id: nota.id }, { transaction: t });
          }
        }
      }
    });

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
    if (esRepetido(err)) return res.status(409).json({ message: "Ese número ya lo tiene otra nota." });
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

      // La aprobación y las cotizaciones pendientes van juntas: el proveedor
      // que contesta por WhatsApp tiene que encontrar la suya
      // (utils/pedidoCotizacion.js).
      const { notas_gestion } = req.body;
      const rubros = await rubrosConProveedores(nota);
      await sequelize.transaction(async (t) => {
        await nota.update({ estado: "aprobada", notas_gestion: notas_gestion ?? nota.notas_gestion }, { transaction: t });
        await prepararCotizaciones(nota, rubros, { transaction: t });
      });

      // Los avisos, con la nota ya aprobada: si uno falla, no la desaprueba ni
      // corta los demás, y la respuesta dice a quién no le llegó.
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
      const pedidos = await mandarPedidos(nota, rubros);

      res.json({ ok: true, message: `Nota aprobada. ${textoDelPedido(pedidos)}`, nota, pedidos });
    } catch (err) {
      console.error("Error aprobando nota de pedido:", err);
      res.status(500).json({ message: "Error al aprobar nota de pedido" });
    }
  }
);

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/notas-pedido/:id/reenviar-pedido — { proveedor_id? }
// Vuelve a mandar el pedido de cotización de una nota aprobada: a los
// proveedores que todavía no contestaron (también a los que se agregaron al
// rubro después de aprobarla), o solo a uno. Para cuando el envío falló, el
// proveedor perdió el mensaje o se cargó un proveedor nuevo.
// ─────────────────────────────────────────────────────────────────────────────
router.post(
  "/:id/reenviar-pedido",
  authMiddleware,
  hasRole(["admin", "compras"]),
  async (req, res) => {
    try {
      const nota = await NotaPedido.findByPk(req.params.id, { include: conRenglones });
      if (!nota) return res.status(404).json({ message: "Nota de pedido no encontrada" });
      if (nota.estado !== "aprobada") {
        return res.status(400).json({ message: "El pedido de cotización se manda solo de notas aprobadas." });
      }
      const rubros = await rubrosConProveedores(nota);
      const deLaNota = new Set(rubros.flatMap((r) => r.proveedores.map((p) => p.id)));
      const uno = req.body?.proveedor_id ? Number(req.body.proveedor_id) : null;
      if (uno && !deLaNota.has(uno)) {
        return res.status(400).json({ message: "Ese proveedor no está en ninguno de los rubros de la nota (o está dado de baja)." });
      }
      await sequelize.transaction((t) => prepararCotizaciones(nota, rubros, { transaction: t }));
      let a;
      if (uno) a = new Set([uno]);
      else {
        const pendientes = await Cotizacion.findAll({ where: { nota_pedido_id: nota.id, estado: "pendiente" }, attributes: ["proveedor_id"] });
        a = new Set(pendientes.map((c) => c.proveedor_id).filter((id) => deLaNota.has(id)));
      }
      if (!a.size) {
        return res.json({ ok: true, message: "Todos los proveedores de la nota ya contestaron: no hay a quién reenviarle.", pedidos: null });
      }
      const pedidos = await mandarPedidos(nota, rubros, { soloProveedores: a });
      res.json({ ok: true, message: textoDelPedido(pedidos), pedidos });
    } catch (err) {
      console.error("Error reenviando el pedido de cotización:", err);
      res.status(500).json({ message: "Error al reenviar el pedido de cotización" });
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
