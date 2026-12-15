import express from "express";
import { Op, QueryTypes } from "sequelize";
import { sequelize } from "../database.js";
import Rubro from "../models/Rubro.js";
import Proveedor from "../models/Proveedor.js";
import ProveedorRubro from "../models/ProveedorRubro.js";
import { authMiddleware } from "./auth.js";
import { hasRole } from "../middlewares/authorization.js";
import { proveedoresPorDefecto, PROVEEDORES_POR_SUBNOTA } from "../utils/subnotas.js";

const router = express.Router();

// ── Los proveedores por defecto de cada rubro (José, 15/12/2026) ─────────
// A cada subnota se le proponen de entrada 5 proveedores: los que Compras marca
// acá como "por defecto" del rubro, en su orden, y si son menos de 5 el sistema
// completa con otros del rubro (utils/subnotas.js → proveedoresPorDefecto). En
// la vista previa de la nota Compras igual saca o agrega los que quiera.
//   GET /api/rubros/:id/proveedores   los del rubro, los marcados y a quiénes se les pediría hoy
//   PUT /api/rubros/:id/por-defecto   { proveedores: [id, ...] } en orden; los demás dejan de serlo

const conTelefono = (p) => String(p.telefono || "").replace(/\D/g, "").length >= 8;

async function proveedoresDelRubro(rubroId) {
  const relaciones = await ProveedorRubro.findAll({
    where: { rubro_id: rubroId },
    include: [{ model: Proveedor, as: "proveedor", attributes: ["id", "nombre", "cuit", "telefono", "activo"] }],
  });
  const propuestos = await proveedoresPorDefecto(rubroId);
  return {
    cantidad_por_subnota: PROVEEDORES_POR_SUBNOTA,
    proveedores: relaciones.filter((r) => r.proveedor)
      .map((r) => ({
        id: r.proveedor.id, nombre: r.proveedor.nombre, cuit: r.proveedor.cuit, telefono: r.proveedor.telefono,
        con_telefono: conTelefono(r.proveedor), activo: !!r.proveedor.activo, por_defecto: !!r.por_defecto, orden: r.orden,
      }))
      .sort((a, b) => (b.por_defecto - a.por_defecto) || (a.orden ?? 1e9) - (b.orden ?? 1e9) || String(a.nombre).localeCompare(String(b.nombre), "es")),
    // A quiénes se les pediría cotización hoy en una subnota de este rubro.
    propuestos: propuestos.map((p) => ({ id: p.id, nombre: p.nombre, con_telefono: conTelefono(p) })),
  };
}

router.get("/:id/proveedores", authMiddleware, hasRole(["admin", "compras"]), async (req, res) => {
  try {
    const rubro = await Rubro.findByPk(req.params.id);
    if (!rubro) return res.status(404).json({ message: "Rubro no encontrado" });
    res.json({ rubro: { id: rubro.id, nombre: rubro.nombre }, ...(await proveedoresDelRubro(rubro.id)) });
  } catch (err) {
    console.error("Error trayendo los proveedores del rubro:", err);
    res.status(500).json({ message: "Error al traer los proveedores del rubro" });
  }
});

router.put("/:id/por-defecto", authMiddleware, hasRole(["admin", "compras"]), async (req, res) => {
  try {
    const rubro = await Rubro.findByPk(req.params.id);
    if (!rubro) return res.status(404).json({ message: "Rubro no encontrado" });
    const lista = Array.isArray(req.body?.proveedores) ? req.body.proveedores.map(Number) : null;
    if (!lista || lista.some((n) => !(n > 0))) return res.status(400).json({ message: "Mandá la lista de proveedores en el orden en que se les pide cotización." });
    if (new Set(lista).size !== lista.length) return res.status(400).json({ message: "Un proveedor está dos veces en la lista." });
    const proveedores = lista.length ? await Proveedor.findAll({ where: { id: { [Op.in]: lista } } }) : [];
    if (proveedores.length !== lista.length) return res.status(400).json({ message: "Uno de los proveedores no existe." });
    const inactivo = proveedores.find((p) => !p.activo);
    if (inactivo) return res.status(400).json({ message: `${inactivo.nombre} está dado de baja: no se le puede pedir cotización.` });

    await sequelize.transaction(async (t) => {
      const relaciones = await ProveedorRubro.findAll({ where: { rubro_id: rubro.id }, transaction: t });
      const porProveedor = new Map(relaciones.map((r) => [Number(r.proveedor_id), r]));
      // Los que dejan de ser por defecto siguen en el rubro.
      for (const r of relaciones) {
        if (!lista.includes(Number(r.proveedor_id)) && (r.por_defecto || r.orden != null)) await r.update({ por_defecto: false, orden: null }, { transaction: t });
      }
      // Uno que todavía no estaba en el rubro queda en el rubro: si se le pide
      // cotización de esto, lo vende.
      for (const [i, id] of lista.entries()) {
        const r = porProveedor.get(id);
        if (r) await r.update({ por_defecto: true, orden: i + 1 }, { transaction: t });
        else await ProveedorRubro.create({ proveedor_id: id, rubro_id: rubro.id, por_defecto: true, orden: i + 1 }, { transaction: t });
      }
    });
    res.json({ rubro: { id: rubro.id, nombre: rubro.nombre }, ...(await proveedoresDelRubro(rubro.id)) });
  } catch (err) {
    console.error("Error guardando los proveedores por defecto:", err);
    res.status(500).json({ message: "Error al guardar los proveedores por defecto" });
  }
});

// GET /api/rubros — todos los roles autenticados
router.get("/", authMiddleware, async (req, res) => {
  try {
    const rubros = await Rubro.findAll({ order: [["nombre", "ASC"]] });
    // Cuántos proveedores tiene cada rubro y cuántos son por defecto (los dados
    // de baja no cuentan): la pantalla de Rubros lo muestra.
    const cuentas = await sequelize.query(
      `SELECT pr.rubro_id, COUNT(*) AS proveedores, SUM(pr.por_defecto = 1) AS por_defecto
         FROM proveedores_rubros pr JOIN proveedores p ON p.id = pr.proveedor_id AND p.activo = 1
        GROUP BY pr.rubro_id`, { type: QueryTypes.SELECT });
    const de = new Map(cuentas.map((c) => [Number(c.rubro_id), c]));
    res.json(rubros.map((r) => ({
      ...r.toJSON(),
      proveedores: Number(de.get(r.id)?.proveedores || 0),
      proveedores_por_defecto: Number(de.get(r.id)?.por_defecto || 0),
    })));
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
