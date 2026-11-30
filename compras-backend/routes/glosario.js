import express from "express";
import { Op } from "sequelize";
import ItemGlosario from "../models/ItemGlosario.js";
import Rubro from "../models/Rubro.js";
import { authMiddleware } from "./auth.js";
import { hasRole } from "../middlewares/authorization.js";
import { SEED_ITEMS } from "../utils/glosarioSeed.js";

const router = express.Router();

// ⚠️ Declarar /activos y /cargar-masivo ANTES de /:id

// GET /api/glosario/activos — solo ítems activos (para modal en nota de pedido)
router.get(
  "/activos",
  authMiddleware,
  async (req, res) => {
    try {
      const items = await ItemGlosario.findAll({
        where: { activo: true },
        include: [{ model: Rubro, as: "rubro" }],
        order: [["nombre", "ASC"]],
      });
      res.json(items);
    } catch (err) {
      console.error("Error obteniendo glosario activos:", err);
      res.status(500).json({ message: "Error al obtener glosario" });
    }
  }
);

// POST /api/glosario/cargar-masivo — carga el seed predefinido
router.post(
  "/cargar-masivo",
  authMiddleware,
  hasRole(["admin"]),
  async (req, res) => {
    try {
      let creados = 0;
      let omitidos = 0;

      for (const item of SEED_ITEMS) {
        // Buscar o crear el rubro por nombre
        const [rubro] = await Rubro.findOrCreate({
          where: { nombre: item.rubro },
          defaults: { nombre: item.rubro, activo: true },
        });

        // Verificar si ya existe un ítem con ese nombre exacto en ese rubro
        const existe = await ItemGlosario.findOne({
          where: { nombre: item.nombre, rubro_id: rubro.id },
        });

        if (existe) {
          omitidos++;
        } else {
          await ItemGlosario.create({
            nombre: item.nombre,
            unidad: item.unidad,
            rubro_id: rubro.id,
            activo: true,
          });
          creados++;
        }
      }

      res.json({
        ok: true,
        creados,
        omitidos,
        message: `${creados} ítems cargados, ${omitidos} ya existían.`,
      });
    } catch (err) {
      console.error("Error en carga masiva:", err);
      res.status(500).json({ message: "Error en carga masiva" });
    }
  }
);

// GET /api/glosario — todos los ítems (con filtros opcionales)
router.get(
  "/",
  authMiddleware,
  async (req, res) => {
    try {
      const where = {};
      if (req.query.rubro_id) where.rubro_id = req.query.rubro_id;
      if (req.query.q) where.nombre = { [Op.like]: `%${req.query.q}%` };

      const items = await ItemGlosario.findAll({
        where,
        include: [{ model: Rubro, as: "rubro" }],
        order: [
          [{ model: Rubro, as: "rubro" }, "nombre", "ASC"],
          ["nombre", "ASC"],
        ],
      });
      res.json(items);
    } catch (err) {
      console.error("Error obteniendo glosario:", err);
      res.status(500).json({ message: "Error al obtener glosario" });
    }
  }
);

// POST /api/glosario — crear ítem
router.post(
  "/",
  authMiddleware,
  hasRole(["admin", "jefe_obra"]),
  async (req, res) => {
    try {
      const { nombre, unidad, rubro_id } = req.body;
      if (!nombre || !unidad || !rubro_id) {
        return res.status(400).json({ message: "nombre, unidad y rubro_id son requeridos" });
      }
      const item = await ItemGlosario.create({ nombre, unidad, rubro_id, activo: true });
      const result = await ItemGlosario.findByPk(item.id, {
        include: [{ model: Rubro, as: "rubro" }],
      });
      res.status(201).json(result);
    } catch (err) {
      console.error("Error creando ítem glosario:", err);
      res.status(500).json({ message: "Error al crear ítem" });
    }
  }
);

// PUT /api/glosario/:id — editar ítem
router.put(
  "/:id",
  authMiddleware,
  hasRole(["admin"]),
  async (req, res) => {
    try {
      const item = await ItemGlosario.findByPk(req.params.id);
      if (!item) return res.status(404).json({ message: "Ítem no encontrado" });
      await item.update(req.body);
      const result = await ItemGlosario.findByPk(item.id, {
        include: [{ model: Rubro, as: "rubro" }],
      });
      res.json(result);
    } catch (err) {
      console.error("Error actualizando ítem glosario:", err);
      res.status(500).json({ message: "Error al actualizar ítem" });
    }
  }
);

// DELETE /api/glosario/:id — desactivar (soft delete)
router.delete(
  "/:id",
  authMiddleware,
  hasRole(["admin"]),
  async (req, res) => {
    try {
      const item = await ItemGlosario.findByPk(req.params.id);
      if (!item) return res.status(404).json({ message: "Ítem no encontrado" });
      await item.update({ activo: false });
      res.json({ message: "Ítem desactivado" });
    } catch (err) {
      res.status(500).json({ message: "Error al desactivar ítem" });
    }
  }
);

export default router;
