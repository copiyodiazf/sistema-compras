// Las obras del Sistema de Compras: se crean y se manejan acá, sin depender de
// Costos (models/Obra.js). Las dan de alta el administrador y el jefe de obra,
// que es quien pide los materiales para cada una.
import express from "express";
import { Op } from "sequelize";
import Obra from "../models/Obra.js";
import NotaPedido from "../models/NotaPedido.js";
import { authMiddleware } from "./auth.js";
import { hasRole } from "../middlewares/authorization.js";

const router = express.Router();
const QUIEN_MANEJA = ["admin", "jefe_obra"];

const limpiarNombre = (v) => String(v ?? "").trim().replace(/\s+/g, " ");

// Dos obras con el mismo nombre (sin importar mayúsculas) serían la misma obra
// cargada dos veces: las notas quedarían repartidas entre las dos.
async function nombreOcupado(nombre, salvoId = null) {
  const where = { [Op.and]: [Obra.sequelize.where(Obra.sequelize.fn("LOWER", Obra.sequelize.col("nombre")), nombre.toLowerCase())] };
  if (salvoId) where.id = { [Op.ne]: salvoId };
  return Obra.findOne({ where });
}

// GET /api/obras — las activas (para pedir materiales); con ?todas=1, también
// las cerradas (para mirar notas viejas), con cuántas notas tiene cada una.
router.get("/", authMiddleware, async (req, res) => {
  try {
    const where = req.query.todas ? {} : { activa: true };
    const obras = await Obra.findAll({ where, attributes: ["id", "nombre", "activa"], order: [["nombre", "ASC"]], raw: true });
    if (req.query.todas) {
      const cuentas = await NotaPedido.findAll({
        attributes: ["obra_id", [NotaPedido.sequelize.fn("COUNT", NotaPedido.sequelize.col("id")), "n"]],
        group: ["obra_id"], raw: true,
      });
      const porObra = new Map(cuentas.map((c) => [Number(c.obra_id), Number(c.n)]));
      for (const o of obras) o.notas = porObra.get(Number(o.id)) || 0;
    }
    res.json(obras.map((o) => ({ ...o, activa: !!o.activa })));
  } catch (err) {
    console.error("Error listando obras:", err);
    res.status(500).json({ message: "Error al obtener las obras" });
  }
});

// POST /api/obras — { nombre }
router.post("/", authMiddleware, hasRole(QUIEN_MANEJA), async (req, res) => {
  try {
    const nombre = limpiarNombre(req.body?.nombre);
    if (nombre.length < 2) return res.status(400).json({ message: "Escribí el nombre de la obra." });
    if (nombre.length > 200) return res.status(400).json({ message: "El nombre es demasiado largo." });
    const ya = await nombreOcupado(nombre);
    if (ya) return res.status(409).json({ message: `Ya hay una obra "${ya.nombre}"${ya.activa ? "" : " (cerrada: podés reabrirla)"}.` });
    const obra = await Obra.create({ nombre, activa: true });
    res.status(201).json({ id: obra.id, nombre: obra.nombre, activa: true });
  } catch (err) {
    console.error("Error creando la obra:", err);
    res.status(500).json({ message: "Error al crear la obra" });
  }
});

// PUT /api/obras/:id — { nombre?, activa? }: corregir el nombre, cerrarla o reabrirla.
router.put("/:id", authMiddleware, hasRole(QUIEN_MANEJA), async (req, res) => {
  try {
    const obra = await Obra.findByPk(req.params.id);
    if (!obra) return res.status(404).json({ message: "Obra no encontrada" });
    const cambios = {};
    if (req.body?.nombre !== undefined) {
      const nombre = limpiarNombre(req.body.nombre);
      if (nombre.length < 2) return res.status(400).json({ message: "Escribí el nombre de la obra." });
      const ya = await nombreOcupado(nombre, obra.id);
      if (ya) return res.status(409).json({ message: `Ya hay otra obra "${ya.nombre}".` });
      cambios.nombre = nombre;
    }
    if (req.body?.activa !== undefined) cambios.activa = !!req.body.activa;
    if (!Object.keys(cambios).length) return res.status(400).json({ message: "No hay nada que cambiar." });
    await obra.update(cambios);
    res.json({ id: obra.id, nombre: obra.nombre, activa: !!obra.activa });
  } catch (err) {
    console.error("Error editando la obra:", err);
    res.status(500).json({ message: "Error al guardar la obra" });
  }
});

// DELETE /api/obras/:id — solo el administrador, y solo una sin notas de pedido
// (una cargada por error). Con notas se cierra: sus notas son historia.
router.delete("/:id", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const obra = await Obra.findByPk(req.params.id);
    if (!obra) return res.status(404).json({ message: "Obra no encontrada" });
    const notas = await NotaPedido.count({ where: { obra_id: obra.id } });
    if (notas) {
      return res.status(400).json({ message: `"${obra.nombre}" tiene ${notas} nota(s) de pedido: no se borra. Cerrala y deja de ofrecerse para pedidos nuevos.` });
    }
    await obra.destroy();
    res.json({ message: `"${obra.nombre}" se borró.` });
  } catch (err) {
    console.error("Error borrando la obra:", err);
    res.status(500).json({ message: "Error al borrar la obra" });
  }
});

export default router;
