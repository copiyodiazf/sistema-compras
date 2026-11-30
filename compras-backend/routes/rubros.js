import express from "express";
import Rubro from "../models/Rubro.js";
import { authMiddleware } from "./auth.js";
import { hasRole } from "../middlewares/authorization.js";

const router = express.Router();

// GET /api/rubros — todos los roles autenticados
router.get("/", authMiddleware, async (req, res) => {
  try {
    const rubros = await Rubro.findAll({ order: [["nombre", "ASC"]] });
    res.json(rubros);
  } catch (err) {
    res.status(500).json({ message: "Error al obtener rubros" });
  }
});

// GET /api/rubros/activos — solo rubros activos (usado en selects de formularios)
router.get("/activos", authMiddleware, async (req, res) => {
  try {
    const rubros = await Rubro.findAll({
      where: { activo: true },
      order: [["nombre", "ASC"]],
    });
    res.json(rubros);
  } catch (err) {
    res.status(500).json({ message: "Error al obtener rubros activos" });
  }
});

// POST /api/rubros — solo admin
router.post("/", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const { nombre } = req.body;
    if (!nombre) return res.status(400).json({ message: "El nombre es requerido" });
    const rubro = await Rubro.create({ nombre, activo: true });
    res.status(201).json(rubro);
  } catch (err) {
    res.status(500).json({ message: "Error al crear rubro" });
  }
});

// PUT /api/rubros/:id — solo admin
router.put("/:id", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const rubro = await Rubro.findByPk(req.params.id);
    if (!rubro) return res.status(404).json({ message: "Rubro no encontrado" });
    const { nombre, activo } = req.body;
    await rubro.update({ nombre: nombre ?? rubro.nombre, activo: activo ?? rubro.activo });
    res.json(rubro);
  } catch (err) {
    res.status(500).json({ message: "Error al actualizar rubro" });
  }
});

// DELETE /api/rubros/:id — soft delete (activo=false), solo admin
router.delete("/:id", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const rubro = await Rubro.findByPk(req.params.id);
    if (!rubro) return res.status(404).json({ message: "Rubro no encontrado" });
    await rubro.update({ activo: false });
    res.json({ message: "Rubro desactivado" });
  } catch (err) {
    res.status(500).json({ message: "Error al desactivar rubro" });
  }
});

export default router;
