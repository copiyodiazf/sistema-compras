import express from "express";
import Proveedor from "../models/Proveedor.js";
import ProveedorRubro from "../models/ProveedorRubro.js";
import Rubro from "../models/Rubro.js";
import { authMiddleware } from "./auth.js";
import { hasRole } from "../middlewares/authorization.js";
import { esCuit, normalizarCuit } from "../utils/validacion.js";
import { proveedorConCuit } from "../utils/listadoProveedores.js";
import {
  costosConfigurado, esCostos, proveedoresParaCompartir, sincronizarProveedores,
} from "../utils/sistemaCostos.js";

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

// GET /api/proveedores/compartidos — lo que se le pasa al Sistema de Costos.
// No lleva sesión de usuario: lo pide el servidor de Costos, con la clave compartida.
router.get("/compartidos", async (req, res) => {
  if (!process.env.CLAVE_ENTRE_SISTEMAS) return res.status(404).json({ message: "No configurado" });
  if (!esCostos(req)) return res.status(401).json({ message: "Clave inválida" });
  try {
    res.json(await proveedoresParaCompartir());
  } catch (err) {
    console.error("Compartiendo proveedores:", err);
    res.status(500).json({ message: "Error al compartir los proveedores" });
  }
});

// POST /api/proveedores/sincronizar — traer ya los del Sistema de Costos.
router.post("/sincronizar", authMiddleware, hasRole(["admin", "compras"]), async (req, res) => {
  const r = await sincronizarProveedores({ forzar: true });
  if (r.error) return res.status(costosConfigurado() ? 502 : 400).json({ message: r.error });
  res.json(r);
});

// GET /api/proveedores
router.get(
  "/",
  authMiddleware,
  hasRole(["admin", "compras", "control_gestion"]),
  async (req, res) => {
    try {
      // Los nuevos de Costos llegan de fondo: el que mira no espera, y la próxima vez ya están.
      if (costosConfigurado()) sincronizarProveedores().catch(() => {});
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

      // Reemplazar rubros si se proporcionan
      if (Array.isArray(rubros)) {
        await ProveedorRubro.destroy({ where: { proveedor_id: proveedor.id } });
        for (const rubro_id of rubros) {
          await ProveedorRubro.create({ proveedor_id: proveedor.id, rubro_id });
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
