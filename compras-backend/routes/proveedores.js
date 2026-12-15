import express from "express";
import Proveedor from "../models/Proveedor.js";
import ProveedorRubro from "../models/ProveedorRubro.js";
import Rubro from "../models/Rubro.js";
import { authMiddleware } from "./auth.js";
import { hasRole } from "../middlewares/authorization.js";
import { esCuit, normalizarCuit } from "../utils/validacion.js";
import { proveedorConCuit } from "../utils/listadoProveedores.js";

const router = express.Router();

const CUIT_INVALIDO = "El CUIT no es válido: revisá los 11 números (el último es un dígito verificador).";

// El CUIT del cuerpo del pedido, validado y sin guiones. Devuelve { cuit } o
// { error } listo para contestar. Vacío es válido: se carga de a poco.
async function cuitDelPedido(valor, salvoId = null) {
  if (valor === undefined) return {};
  const cuit = normalizarCuit(valor);
  if (!cuit) return { cuit: null };
  if (!esCuit(cuit)) return { error: [400, CUIT_INVALIDO] };
  const ya = await proveedorConCuit(cuit, salvoId);
  if (ya) return { error: [409, `Ese CUIT ya está en el listado como "${ya.nombre}".`] };
  return { cuit };
}

// Los proveedores de Compras son de Compras: no se comparten con el Sistema de
// Costos ni con la otra empresa (pedido de José, 30/11/2026: "son sistemas
// totalmente distintos"). Al pasar a sistema aparte se copiaron una sola vez los
// que había en Costos (scripts/traer-de-costos.mjs); de ahí en adelante, cada uno
// con su listado.

// GET /api/proveedores
router.get(
  "/",
  authMiddleware,
  hasRole(["admin", "compras", "control_gestion"]),
  async (req, res) => {
    try {
      const proveedores = await Proveedor.findAll({
        include: [
          {
            model: ProveedorRubro,
            as: "proveedorRubros",
            include: [{ model: Rubro, as: "rubro" }],
          },
        ],
        order: [["nombre", "ASC"]],
      });
      res.json(proveedores);
    } catch (err) {
      console.error("Error obteniendo proveedores:", err);
      res.status(500).json({ message: "Error al obtener proveedores" });
    }
  }
);

// GET /api/proveedores/:id
router.get(
  "/:id",
  authMiddleware,
  hasRole(["admin", "compras", "control_gestion"]),
  async (req, res) => {
    try {
      const proveedor = await Proveedor.findByPk(req.params.id, {
        include: [
          {
            model: ProveedorRubro,
            as: "proveedorRubros",
            include: [{ model: Rubro, as: "rubro" }],
          },
        ],
      });
      if (!proveedor) return res.status(404).json({ message: "Proveedor no encontrado" });
      res.json(proveedor);
    } catch (err) {
      res.status(500).json({ message: "Error al obtener proveedor" });
    }
  }
);

// POST /api/proveedores — admin o compras
// Body: { nombre, telefono, email, rubros: [rubro_id, ...] }
router.post(
  "/",
  authMiddleware,
  hasRole(["admin", "compras"]),
  async (req, res) => {
    try {
      const { nombre, telefono, email, rubros = [] } = req.body;
      if (!nombre) return res.status(400).json({ message: "El nombre es requerido" });
      const c = await cuitDelPedido(req.body.cuit);
      if (c.error) return res.status(c.error[0]).json({ message: c.error[1] });

      const proveedor = await Proveedor.create({
        nombre: String(nombre).trim(), cuit: c.cuit ?? null, telefono, email, activo: true,
      });

      for (const rubro_id of rubros) {
        await ProveedorRubro.create({ proveedor_id: proveedor.id, rubro_id });
      }

      const result = await Proveedor.findByPk(proveedor.id, {
        include: [
          {
            model: ProveedorRubro,
            as: "proveedorRubros",
            include: [{ model: Rubro, as: "rubro" }],
          },
        ],
      });
      res.status(201).json(result);
    } catch (err) {
      console.error("Error creando proveedor:", err);
      res.status(500).json({ message: "Error al crear proveedor" });
    }
  }
);

// PUT /api/proveedores/:id — admin o compras
// Body: { nombre, telefono, email, activo, rubros: [rubro_id, ...] }
router.put(
  "/:id",
  authMiddleware,
  hasRole(["admin", "compras"]),
  async (req, res) => {
    try {
      const proveedor = await Proveedor.findByPk(req.params.id);
      if (!proveedor) return res.status(404).json({ message: "Proveedor no encontrado" });

      const { rubros, ...datos } = req.body;
      if (datos.cuit !== undefined) {
        const c = await cuitDelPedido(datos.cuit, proveedor.id);
        if (c.error) return res.status(c.error[0]).json({ message: c.error[1] });
        datos.cuit = c.cuit;
      }
      if (datos.nombre !== undefined) datos.nombre = String(datos.nombre).trim();
      await proveedor.update(datos);

      // Los rubros, si vienen: se sacan los que ya no están y se suman los
      // nuevos. Los que quedan no se tocan, así conservan si son "por defecto"
      // del rubro y su orden (Rubros → Proveedores por defecto). Antes se
      // borraban todos y se volvían a crear.
      if (Array.isArray(rubros)) {
        const pedidos = [...new Set(rubros.map(Number).filter((n) => n > 0))];
        const actuales = await ProveedorRubro.findAll({ where: { proveedor_id: proveedor.id } });
        for (const r of actuales) if (!pedidos.includes(Number(r.rubro_id))) await r.destroy();
        const tiene = new Set(actuales.map((r) => Number(r.rubro_id)));
        for (const rubro_id of pedidos) {
          if (!tiene.has(rubro_id)) await ProveedorRubro.create({ proveedor_id: proveedor.id, rubro_id });
        }
      }

      const result = await Proveedor.findByPk(proveedor.id, {
        include: [
          {
            model: ProveedorRubro,
            as: "proveedorRubros",
            include: [{ model: Rubro, as: "rubro" }],
          },
        ],
      });
      res.json(result);
    } catch (err) {
      console.error("Error actualizando proveedor:", err);
      res.status(500).json({ message: "Error al actualizar proveedor" });
    }
  }
);

// DELETE /api/proveedores/:id — soft delete, solo admin
router.delete("/:id", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const proveedor = await Proveedor.findByPk(req.params.id);
    if (!proveedor) return res.status(404).json({ message: "Proveedor no encontrado" });
    await proveedor.update({ activo: false });
    res.json({ message: "Proveedor desactivado" });
  } catch (err) {
    res.status(500).json({ message: "Error al desactivar proveedor" });
  }
});

export default router;
