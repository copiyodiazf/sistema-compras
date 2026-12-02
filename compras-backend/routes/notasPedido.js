// Las notas de pedido. Circuito nuevo (José, 02/12/2026), sin Control de Gestión:
//
//   el jefe de obra arma la nota (borrador) y la manda a Compras (enviada). Al
//   mandarla, el sistema la divide en subnotas por rubro y le propone hasta 3
//   proveedores a cada una (utils/subnotas.js). Compras la revisa: mueve
//   renglones, crea o renombra subnotas, agrega o saca proveedores, y la
//   autoriza (en_cotizacion: salen los pedidos, utils/pedidoCotizacion.js) o se
//   la devuelve al jefe con un motivo (rechazada: el jefe la corrige y la
//   vuelve a mandar). Cuando todas las subnotas están adjudicadas, cerrada.
//
// Autorizan Compras y el administrador. El rol control_gestion puede seguir
// existiendo y mirar, pero ya no interviene.
import express from "express";
import multer from "multer";
import { Op } from "sequelize";
import NotaPedido from "../models/NotaPedido.js";
import NotaPedidoItem from "../models/NotaPedidoItem.js";
import Subnota from "../models/Subnota.js";
import Obra from "../models/Obra.js";
import Usuario from "../models/Usuario.js";
import Rubro from "../models/Rubro.js";
import ItemGlosario from "../models/ItemGlosario.js";
import Cotizacion from "../models/Cotizacion.js";
import CotizacionItem from "../models/CotizacionItem.js";
import Proveedor from "../models/Proveedor.js";
import { sequelize } from "../database.js";
import { authMiddleware } from "./auth.js";
import { hasRole } from "../middlewares/authorization.js";
import { correoNotaEnviada } from "../utils/mailer.js";
import { avisarACompras } from "../utils/avisos.js";
import { parsearNotaArchivo, sugerirRubroLocal } from "../utils/parsearNotaExcel.js";
import { dividirEnSubnotas, borrarSubnotas, renumerar, proximoNumero, codigoSubnota } from "../utils/subnotas.js";
import { subnotasParaPantalla, datosDeNota } from "../utils/cuadros.js";
import { cargarCotizacion, mandarPedido, mandarPedidos, agrupar, textoDeEnvios } from "../utils/pedidoCotizacion.js";
import { ErrorDePedido, responderError } from "../utils/errores.js";
import { hoyArgentina } from "../utils/fechas.js";

const upload = multer({ defParamCharset: "utf8", storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const router = express.Router();

const AUTORIZAN = ["admin", "compras"];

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

// La nota con su obra, sus renglones (con el rubro) y quién la hizo.
const completa = [
  { model: Obra, as: "obra", attributes: ["id", "nombre"] },
  { model: Usuario, as: "creadoPor", attributes: ["id", "nombre", "email"] },
  { model: NotaPedidoItem, as: "items", include: [{ model: Rubro, as: "rubro" }] },
];

// Solo lo que es del renglón, y la nota es la de la URL: con "...item" al
// final, un nota_pedido_id en el cuerpo pisaba el correcto y un jefe de obra
// podía meter renglones en la nota de otro (auditoría del 19/11/2026).
const CAMPOS_ITEM = ["rubro_id", "descripcion", "cantidad", "unidad", "observaciones"];
const camposDeItem = (item) => Object.fromEntries(CAMPOS_ITEM.filter((k) => item[k] !== undefined).map((k) => [k, item[k]]));

/** La nota, o un 404; el jefe de obra solo ve las suyas. */
async function notaPara(req, { include = completa, transaction } = {}) {
  const nota = await NotaPedido.findByPk(req.params.id, { include, transaction });
  if (!nota) throw new ErrorDePedido(404, "Nota de pedido no encontrada");
  if (req.user.rol === "jefe_obra" && nota.creado_por_id !== req.user.id) throw new ErrorDePedido(403, "Esa nota es de otro jefe de obra.");
  return nota;
}

/** La subnota de la URL, que tiene que ser de la nota. */
async function subnotaDe(nota, subId, { transaction } = {}) {
  const sub = await Subnota.findOne({ where: { id: subId, nota_pedido_id: nota.id }, transaction });
  if (!sub) throw new ErrorDePedido(404, "Esa subnota no es de esta nota.");
  return sub;
}

const enPreparacion = (nota) => {
  if (nota.estado !== "enviada") {
    throw new ErrorDePedido(400, "Las subnotas se arman mientras la nota está enviada a Compras, antes de autorizarla.");
  }
};

/**
 * Una nota que llegó a "enviada" sin subnotas (la mudanza desde Costos pasa
 * así las que estaban pendientes de Control de Gestión) se divide ahora.
 */
async function asegurarSubnotas(nota) {
  if (nota.estado !== "enviada") return;
  const sueltos = await NotaPedidoItem.count({ where: { nota_pedido_id: nota.id, subnota_id: null } });
  if (!sueltos || (await Subnota.count({ where: { nota_pedido_id: nota.id } }))) return;
  await sequelize.transaction((t) => dividirEnSubnotas(nota, { transaction: t }));
}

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
router.get("/", authMiddleware, async (req, res) => {
  try {
    const where = {};
    if (req.user.rol === "jefe_obra") where.creado_por_id = req.user.id;
    if (req.query.obra_id) where.obra_id = req.query.obra_id;
    if (req.query.estado) where.estado = String(req.query.estado).split(",");

    const notas = await NotaPedido.findAll({
      where,
      include: [
        { model: Obra, as: "obra", attributes: ["id", "nombre"] },
        { model: Usuario, as: "creadoPor", attributes: ["id", "nombre", "email"] },
        { model: NotaPedidoItem, as: "items", attributes: ["id"] },
      ],
      order: [["createdAt", "DESC"]],
    });
    res.json(notas);
  } catch (err) {
    console.error("Error listando notas de pedido:", err);
    res.status(500).json({ message: "Error al obtener notas de pedido" });
  }
});

// GET /api/notas-pedido/:id — detalle con renglones y rubro
router.get("/:id", authMiddleware, async (req, res) => {
  try {
    res.json(await notaPara(req));
  } catch (err) {
    responderError(res, err, "Error al obtener nota de pedido");
  }
});

// GET /api/notas-pedido/:id/subnotas — cada subnota con sus renglones y sus
// proveedores (el estado de cada pedido). Para Compras, con el link para
// mandar a mano lo que no salió.
router.get("/:id/subnotas", authMiddleware, async (req, res) => {
  try {
    const nota = await notaPara(req);
    await asegurarSubnotas(nota);
    const deCompras = AUTORIZAN.includes(req.user.rol);
    const subnotas = await subnotasParaPantalla(nota, { conTelefonos: deCompras });
    const sin_subnota = (await NotaPedidoItem.findAll({ where: { nota_pedido_id: nota.id, subnota_id: null }, order: [["id", "ASC"]] }))
      .map((i) => ({ id: i.id, descripcion: i.descripcion, cantidad: Number(i.cantidad), unidad: i.unidad }));
    res.json({ nota: datosDeNota(nota), subnotas, sin_subnota });
  } catch (err) {
    responderError(res, err, "Error al obtener las subnotas");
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
// Body: { fecha, obra_id, items: [{rubro_id, descripcion, cantidad, unidad, observaciones}] }
router.post("/", authMiddleware, hasRole(["admin", "jefe_obra"]), async (req, res) => {
  try {
    // El número que manda la pantalla no se usa: lo pidió al abrir el
    // formulario, y si otro guardó una nota mientras tanto, era el mismo.
    const { fecha, obra_id, items = [] } = req.body;
    if (!fecha || !obra_id) return res.status(400).json({ message: "Falta la fecha o la obra." });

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
            numero: await generarProximoNumero(t), fecha, obra_id, estado: "borrador", creado_por_id: req.user.id,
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
    res.status(201).json(await NotaPedido.findByPk(nota.id, { include: completa }));
  } catch (err) {
    console.error("Error creando nota de pedido:", err);
    res.status(500).json({ message: "Error al crear nota de pedido" });
  }
});

// PUT /api/notas-pedido/:id — editar cabecera + renglones
//   jefe_obra: la suya, en borrador o devuelta por Compras
//   admin: la cabecera siempre (el número solo él); los renglones, igual que el jefe
// Los renglones no se tocan después de mandarla: ya están repartidos en
// subnotas (y quizás pedidos a los proveedores). Si hay que cambiarlos, Compras
// la devuelve al jefe.
// Body: { numero, fecha, obra_id, items: [...] }
router.put("/:id", authMiddleware, async (req, res) => {
  try {
    const rol = req.user.rol;
    if (!["admin", "jefe_obra"].includes(rol)) return res.status(403).json({ message: "Las notas las corrige el jefe de obra que las hizo (o un administrador)." });
    const nota = await notaPara(req, { include: [] });
    const editable = ["borrador", "rechazada"].includes(nota.estado);
    if (rol === "jefe_obra" && !editable) {
      return res.status(400).json({ message: "La nota ya está en Compras: no se puede editar. Si hay que cambiar algo, pedile a Compras que te la devuelva." });
    }

    const { items, ...datos } = req.body;
    if (Array.isArray(items) && !editable) {
      return res.status(400).json({ message: "Los renglones se cambian con la nota en borrador o devuelta: esta ya está en Compras." });
    }
    const update = {};
    if (datos.fecha !== undefined) update.fecha = datos.fecha;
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
      // Con el número nuevo, los códigos de las subnotas que todavía no salieron.
      if (update.numero && nota.estado === "enviada") {
        for (const s of await Subnota.findAll({ where: { nota_pedido_id: nota.id }, transaction: t })) {
          await s.update({ codigo: codigoSubnota(update.numero, s.numero) }, { transaction: t });
        }
      }
      if (Array.isArray(items)) {
        await NotaPedidoItem.destroy({ where: { nota_pedido_id: nota.id }, transaction: t });
        for (const item of items) {
          if (item.rubro_id && item.descripcion && item.cantidad && item.unidad) {
            await NotaPedidoItem.create({ ...camposDeItem(item), nota_pedido_id: nota.id }, { transaction: t });
          }
        }
      }
    });
    res.json(await NotaPedido.findByPk(nota.id, { include: completa }));
  } catch (err) {
    if (esRepetido(err)) return res.status(409).json({ message: "Ese número ya lo tiene otra nota." });
    responderError(res, err, "Error al actualizar nota de pedido");
  }
});

// PUT /api/notas-pedido/:id/enviar — el jefe de obra se la manda a Compras.
// borrador o rechazada → enviada. Se divide en subnotas por rubro, con sus
// proveedores propuestos, y se le avisa a Compras.
router.put("/:id/enviar", authMiddleware, hasRole(["admin", "jefe_obra"]), async (req, res) => {
  try {
    const nota = await notaPara(req);
    if (!["borrador", "rechazada"].includes(nota.estado)) {
      return res.status(400).json({ message: "La nota ya está en Compras." });
    }
    if (!nota.items?.length) return res.status(400).json({ message: "La nota tiene que tener al menos un material." });

    const subnotas = await sequelize.transaction(async (t) => {
      await nota.update({ estado: "enviada", enviada_at: new Date() }, { transaction: t });
      return dividirEnSubnotas(nota, { transaction: t });
    });

    await avisarACompras(
      `📋 *Nueva nota de pedido para Compras*\nN° ${nota.numero} — ${nota.obra?.nombre || ""}\n` +
      `${nota.items.length} material(es) en ${subnotas.length} subnota(s). Entrá al sistema para revisarla y autorizar los pedidos.`,
      { asunto: `Nueva nota de pedido N° ${nota.numero} — ${nota.obra?.nombre || ""}`, html: correoNotaEnviada(nota) }
    );

    res.json({
      ok: true,
      message: `Nota enviada a Compras. Quedó dividida en ${subnotas.length} subnota(s) por rubro.`,
      nota: datosDeNota(nota),
      subnotas: subnotas.length,
    });
  } catch (err) {
    responderError(res, err, "Error al enviar nota de pedido");
  }
});

// PUT /api/notas-pedido/:id/rechazar — Compras se la devuelve al jefe de obra.
// enviada → rechazada, con el motivo. Las subnotas se deshacen: cuando la
// vuelva a mandar se arman de nuevo con lo que haya corregido.
// Body: { motivo_rechazo }
router.put("/:id/rechazar", authMiddleware, hasRole(AUTORIZAN), async (req, res) => {
  try {
    const nota = await notaPara(req, { include: [] });
    if (nota.estado !== "enviada") return res.status(400).json({ message: "Solo se devuelve una nota que llegó a Compras y todavía no se autorizó." });
    const motivo = String(req.body?.motivo_rechazo || "").trim();
    if (!motivo) return res.status(400).json({ message: "Escribí por qué se la devolvés al jefe de obra: es lo que va a leer." });
    await sequelize.transaction(async (t) => {
      await borrarSubnotas(nota.id, { transaction: t });
      await nota.update({ estado: "rechazada", motivo_rechazo: motivo.slice(0, 2000) }, { transaction: t });
    });
    res.json({ ok: true, message: "Nota devuelta al jefe de obra.", nota: datosDeNota(nota) });
  } catch (err) {
    responderError(res, err, "Error al devolver la nota");
  }
});

// ── La vista previa de Compras (con la nota enviada) ─────────────────────────

// POST /api/notas-pedido/:id/subnotas — { nombre, rubro_id? } una subnota nueva, vacía
router.post("/:id/subnotas", authMiddleware, hasRole(AUTORIZAN), async (req, res) => {
  try {
    const nota = await notaPara(req, { include: [] });
    enPreparacion(nota);
    const nombre = String(req.body?.nombre || "").trim().replace(/\s+/g, " ");
    if (!nombre) return res.status(400).json({ message: "Ponele un nombre a la subnota." });
    const rubro_id = req.body?.rubro_id ? Number(req.body.rubro_id) : null;
    if (rubro_id && !(await Rubro.findByPk(rubro_id))) return res.status(400).json({ message: "Ese rubro no existe." });
    const sub = await sequelize.transaction(async (t) => {
      const n = await proximoNumero(nota.id, { transaction: t });
      return Subnota.create({ nota_pedido_id: nota.id, numero: n, codigo: codigoSubnota(nota.numero, n), nombre: nombre.slice(0, 120), rubro_id, estado: "preparacion" }, { transaction: t });
    });
    res.status(201).json(sub);
  } catch (err) {
    responderError(res, err, "Error al crear la subnota", { repetido: "Otra persona creó una subnota al mismo tiempo: probá de nuevo." });
  }
});

// PUT /api/notas-pedido/:id/subnotas/:subId — { nombre } renombrarla (también
// después de autorizar: el código no cambia)
router.put("/:id/subnotas/:subId", authMiddleware, hasRole(AUTORIZAN), async (req, res) => {
  try {
    const nota = await notaPara(req, { include: [] });
    if (!["enviada", "en_cotizacion"].includes(nota.estado)) return res.status(400).json({ message: "Esta nota ya no se puede cambiar." });
    const sub = await subnotaDe(nota, req.params.subId);
    const nombre = String(req.body?.nombre || "").trim().replace(/\s+/g, " ");
    if (!nombre) return res.status(400).json({ message: "La subnota tiene que tener un nombre." });
    await sub.update({ nombre: nombre.slice(0, 120) });
    res.json(sub);
  } catch (err) {
    responderError(res, err, "Error al renombrar la subnota");
  }
});

// DELETE /api/notas-pedido/:id/subnotas/:subId — borrar una subnota vacía
router.delete("/:id/subnotas/:subId", authMiddleware, hasRole(AUTORIZAN), async (req, res) => {
  try {
    const nota = await notaPara(req, { include: [] });
    enPreparacion(nota);
    const sub = await subnotaDe(nota, req.params.subId);
    if (await NotaPedidoItem.count({ where: { subnota_id: sub.id } })) {
      return res.status(400).json({ message: `La subnota ${sub.codigo} tiene renglones: movelos a otra antes de borrarla.` });
    }
    await sequelize.transaction(async (t) => {
      await Cotizacion.destroy({ where: { subnota_id: sub.id }, transaction: t });
      await sub.destroy({ transaction: t });
      await renumerar(nota, { transaction: t });
    });
    res.json({ ok: true, message: "Subnota borrada." });
  } catch (err) {
    responderError(res, err, "Error al borrar la subnota");
  }
});

// PUT /api/notas-pedido/:id/renglones/:itemId — { subnota_id } mover un renglón a otra subnota
router.put("/:id/renglones/:itemId", authMiddleware, hasRole(AUTORIZAN), async (req, res) => {
  try {
    const nota = await notaPara(req, { include: [] });
    enPreparacion(nota);
    const item = await NotaPedidoItem.findOne({ where: { id: req.params.itemId, nota_pedido_id: nota.id } });
    if (!item) return res.status(404).json({ message: "Ese renglón no es de esta nota." });
    const sub = await subnotaDe(nota, req.body?.subnota_id);
    await item.update({ subnota_id: sub.id });
    res.json({ ok: true, message: `"${item.descripcion}" pasó a ${sub.codigo} (${sub.nombre}).` });
  } catch (err) {
    responderError(res, err, "Error al mover el renglón");
  }
});

// POST /api/notas-pedido/:id/subnotas/:subId/proveedores — { proveedor_id, enviar? }
// Agrega un proveedor a la subnota (cualquiera activo, no solo los del rubro).
// Con la nota ya en cotización, se le manda el pedido en el momento (salvo
// enviar: false, por ejemplo si su presupuesto llegó por otro lado).
router.post("/:id/subnotas/:subId/proveedores", authMiddleware, hasRole(AUTORIZAN), async (req, res) => {
  try {
    const nota = await notaPara(req, { include: [] });
    if (!["enviada", "en_cotizacion"].includes(nota.estado)) return res.status(400).json({ message: "A esta nota ya no se le agregan proveedores." });
    const sub = await subnotaDe(nota, req.params.subId);
    if (sub.estado === "adjudicada") return res.status(400).json({ message: `La subnota ${sub.codigo} ya está adjudicada.` });
    const proveedor = await Proveedor.findByPk(req.body?.proveedor_id);
    if (!proveedor || !proveedor.activo) return res.status(400).json({ message: "Ese proveedor no existe o está dado de baja." });
    if (await Cotizacion.findOne({ where: { subnota_id: sub.id, proveedor_id: proveedor.id } })) {
      return res.status(409).json({ message: `${proveedor.nombre} ya está en la subnota ${sub.codigo}.` });
    }
    const preparando = nota.estado === "enviada";
    const cot = await Cotizacion.create({
      nota_pedido_id: nota.id, subnota_id: sub.id, proveedor_id: proveedor.id, fecha: hoyArgentina(),
      estado: preparando ? "por_enviar" : "pendiente",
    });
    let envio = null;
    if (!preparando && req.body?.enviar !== false) envio = await mandarPedido(await cargarCotizacion(cot.id));
    res.status(201).json({
      ok: true, cotizacion_id: cot.id, envio,
      message: `${proveedor.nombre} agregado a ${sub.codigo}.${envio ? ` ${textoDeEnvios(agrupar([envio]))}` : ""}`,
    });
  } catch (err) {
    responderError(res, err, "Error al agregar el proveedor", { repetido: "Ese proveedor ya está en la subnota." });
  }
});

// DELETE /api/notas-pedido/:id/subnotas/:subId/proveedores/:proveedorId — sacarlo
// de la subnota. Antes de autorizar, siempre; después, solo si todavía no contestó.
router.delete("/:id/subnotas/:subId/proveedores/:proveedorId", authMiddleware, hasRole(AUTORIZAN), async (req, res) => {
  try {
    const nota = await notaPara(req, { include: [] });
    const sub = await subnotaDe(nota, req.params.subId);
    const cot = await Cotizacion.findOne({ where: { subnota_id: sub.id, proveedor_id: req.params.proveedorId }, include: [{ model: CotizacionItem, as: "items" }] });
    if (!cot) return res.status(404).json({ message: "Ese proveedor no está en la subnota." });
    if (cot.estado !== "por_enviar" && (cot.estado !== "pendiente" || cot.items.length)) {
      return res.status(400).json({ message: "Ese proveedor ya contestó: su cotización queda en el cuadro. Si no sirve, no la adjudiques." });
    }
    await sequelize.transaction(async (t) => {
      await CotizacionItem.destroy({ where: { cotizacion_id: cot.id }, transaction: t });
      await cot.destroy({ transaction: t });
    });
    res.json({ ok: true, message: "Proveedor sacado de la subnota." });
  } catch (err) {
    responderError(res, err, "Error al sacar el proveedor");
  }
});

// PUT /api/notas-pedido/:id/autorizar — Compras autoriza y salen los pedidos.
// enviada → en_cotizacion. Cada subnota tiene que tener renglones y al menos
// un proveedor. Sale un pedido por subnota y proveedor, con el PDF de esa
// subnota; un envío que falla no corta los demás.
router.put("/:id/autorizar", authMiddleware, hasRole(AUTORIZAN), async (req, res) => {
  try {
    const nota = await notaPara(req, { include: [] });
    if (nota.estado !== "enviada") return res.status(400).json({ message: "Solo se autoriza una nota que llegó a Compras y todavía no se autorizó." });
    await asegurarSubnotas(nota);
    const sueltos = await NotaPedidoItem.count({ where: { nota_pedido_id: nota.id, subnota_id: null } });
    if (sueltos) return res.status(400).json({ message: `Hay ${sueltos} renglón(es) sin subnota: ponelos en alguna.` });
    const subnotas = await Subnota.findAll({
      where: { nota_pedido_id: nota.id },
      include: [{ model: NotaPedidoItem, as: "items", attributes: ["id"] }, { model: Cotizacion, as: "cotizaciones", attributes: ["id"] }],
      order: [["numero", "ASC"]],
    });
    if (!subnotas.length) return res.status(400).json({ message: "La nota no tiene subnotas." });
    const vacias = subnotas.filter((s) => !s.items.length);
    if (vacias.length) return res.status(400).json({ message: `La subnota ${vacias.map((s) => s.codigo).join(", ")} no tiene renglones: borrala o mové algo ahí.` });
    const sinProveedor = subnotas.filter((s) => !s.cotizaciones.length);
    if (sinProveedor.length) {
      return res.status(400).json({ message: `${sinProveedor.map((s) => `${s.codigo} (${s.nombre})`).join(", ")}: no tiene proveedores. Agregá al menos uno.` });
    }

    const ids = await sequelize.transaction(async (t) => {
      await nota.update({ estado: "en_cotizacion", autorizada_at: new Date(), autorizada_por_id: req.user.id }, { transaction: t });
      await Subnota.update({ estado: "cotizando" }, { where: { nota_pedido_id: nota.id }, transaction: t });
      const cots = await Cotizacion.findAll({ where: { subnota_id: { [Op.in]: subnotas.map((s) => s.id) }, estado: "por_enviar" }, order: [["subnota_id", "ASC"], ["id", "ASC"]], transaction: t });
      await Cotizacion.update({ estado: "pendiente", fecha: hoyArgentina() }, { where: { id: { [Op.in]: cots.map((c) => c.id) } }, transaction: t });
      return cots.map((c) => c.id);
    });

    // Con la nota ya autorizada: si un envío falla, no la desautoriza.
    const cots = [];
    for (const id of ids) cots.push(await cargarCotizacion(id));
    const pedidos = await mandarPedidos(cots);
    res.json({ ok: true, message: `Pedidos autorizados. ${textoDeEnvios(pedidos)}`, nota: datosDeNota(await NotaPedido.findByPk(nota.id)), pedidos });
  } catch (err) {
    responderError(res, err, "Error al autorizar la nota");
  }
});

// POST /api/notas-pedido/:id/reenviar-pedido — { cotizacion_id? }
// Vuelve a mandar el pedido: a uno, o a todos los que todavía no contestaron.
router.post("/:id/reenviar-pedido", authMiddleware, hasRole(AUTORIZAN), async (req, res) => {
  try {
    const nota = await notaPara(req, { include: [] });
    if (nota.estado !== "en_cotizacion") return res.status(400).json({ message: "El pedido se reenvía con la nota en cotización." });
    let ids;
    if (req.body?.cotizacion_id) {
      const c = await Cotizacion.findOne({ where: { id: req.body.cotizacion_id, nota_pedido_id: nota.id } });
      if (!c) return res.status(404).json({ message: "Ese pedido no es de esta nota." });
      if (["adjudicada", "por_enviar"].includes(c.estado)) return res.status(400).json({ message: "A ese proveedor no hay que reenviarle el pedido." });
      ids = [c.id];
    } else {
      ids = (await Cotizacion.findAll({ where: { nota_pedido_id: nota.id, estado: "pendiente", subnota_id: { [Op.ne]: null } }, order: [["id", "ASC"]] })).map((c) => c.id);
    }
    if (!ids.length) return res.json({ ok: true, message: "Todos los proveedores ya contestaron: no hay a quién reenviarle.", pedidos: agrupar([]) });
    const cots = [];
    for (const id of ids) cots.push(await cargarCotizacion(id));
    const pedidos = await mandarPedidos(cots);
    res.json({ ok: true, message: textoDeEnvios(pedidos), pedidos });
  } catch (err) {
    responderError(res, err, "Error al reenviar el pedido de cotización");
  }
});

export default router;
