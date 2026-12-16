import express from "express";
import Proveedor from "../models/Proveedor.js";
import ProveedorRubro from "../models/ProveedorRubro.js";
import Rubro from "../models/Rubro.js";
import { authMiddleware } from "./auth.js";
import { hasRole } from "../middlewares/authorization.js";
import { esCuit, normalizarCuit } from "../utils/validacion.js";
import { proveedorConCuit } from "../utils/listadoProveedores.js";
import ProveedorContacto from "../models/ProveedorContacto.js";
import { sequelize } from "../database.js";
import { revisarContactos, verificarContactosLibres, guardarContactos, contactosDe, responderSiContactos, claveTelefono } from "../utils/contactosProveedor.js";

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

// Lo que se devuelve de cada proveedor: sus rubros y sus teléfonos (el
// principal primero).
const CON_TODO = [
  { model: ProveedorRubro, as: "proveedorRubros", include: [{ model: Rubro, as: "rubro" }] },
  { model: ProveedorContacto, as: "contactos" },
];
const ordenContactos = (p) => {
  const j = p.toJSON();
  j.contactos = (j.contactos || []).sort((a, b) => (b.principal - a.principal) || a.id - b.id);
  // Uno cargado antes de los contactos: su teléfono es el principal.
  if (!j.contactos.length && j.telefono) j.contactos = [{ id: null, nombre: null, telefono: j.telefono, principal: true }];
  return j;
};
const conTodo = async (id, transaction) => ordenContactos(await Proveedor.findByPk(id, { include: CON_TODO, transaction }));

// Los teléfonos que vienen en el pedido: la lista `contactos` (la pantalla
// nueva) o, si no viene, el `telefono` suelto (como antes: es el principal y los
// demás quedan). undefined: el pedido no habla de teléfonos.
async function contactosDelPedido(body, proveedor = null) {
  if (Array.isArray(body.contactos)) return revisarContactos(body.contactos);
  if (body.telefono === undefined) return undefined;
  const actuales = proveedor ? await contactosDe(proveedor) : [];
  const nuevo = String(body.telefono || "").trim();
  // Sin teléfono: se saca el principal y queda de principal el siguiente.
  if (!nuevo) return revisarContactos(actuales.filter((c) => !c.principal));
  // Si ya es uno de sus teléfonos, ese pasa a ser el principal.
  const ya = actuales.find((c) => claveTelefono(c.telefono) === claveTelefono(nuevo));
  if (ya) return revisarContactos(actuales.map((c) => ({ ...c, principal: c === ya })));
  // Si no, el principal cambia de número (y conserva su nombre).
  const principal = actuales.find((c) => c.principal);
  return revisarContactos([{ nombre: principal?.nombre || null, telefono: nuevo, principal: true }, ...actuales.filter((c) => !c.principal)]);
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
      const proveedores = await Proveedor.findAll({ include: CON_TODO, order: [["nombre", "ASC"]] });
      res.json(proveedores.map(ordenContactos));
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
      const proveedor = await Proveedor.findByPk(req.params.id, { include: CON_TODO });
      if (!proveedor) return res.status(404).json({ message: "Proveedor no encontrado" });
      res.json(ordenContactos(proveedor));
    } catch (err) {
      res.status(500).json({ message: "Error al obtener proveedor" });
    }
  }
);

// POST /api/proveedores — admin o compras
// Body: { nombre, cuit, email, rubros: [rubro_id, ...], contactos: [{ nombre, telefono, principal }] }
//   (o `telefono` suelto, como antes: queda como el principal)
router.post(
  "/",
  authMiddleware,
  hasRole(["admin", "compras"]),
  async (req, res) => {
    try {
      const { nombre, email, rubros = [] } = req.body;
      if (!nombre) return res.status(400).json({ message: "El nombre es requerido" });
      const c = await cuitDelPedido(req.body.cuit);
      if (c.error) return res.status(c.error[0]).json({ message: c.error[1] });
      const contactos = (await contactosDelPedido(req.body)) || [];
      await verificarContactosLibres(null, contactos);

      const id = await sequelize.transaction(async (t) => {
        const proveedor = await Proveedor.create({
          nombre: String(nombre).trim(), cuit: c.cuit ?? null, telefono: null, email, activo: true,
        }, { transaction: t });
        for (const rubro_id of rubros) {
          await ProveedorRubro.create({ proveedor_id: proveedor.id, rubro_id }, { transaction: t });
        }
        await guardarContactos(proveedor, contactos, { transaction: t });
        return proveedor.id;
      });
      res.status(201).json(await conTodo(id));
    } catch (err) {
      if (responderSiContactos(res, err)) return;
      console.error("Error creando proveedor:", err);
      res.status(500).json({ message: "Error al crear proveedor" });
    }
  }
);

// PUT /api/proveedores/:id — admin o compras
// Body: { nombre, cuit, email, activo, rubros: [rubro_id, ...], contactos: [...] }
//   (o `telefono` suelto: cambia el principal y los demás teléfonos quedan)
router.put(
  "/:id",
  authMiddleware,
  hasRole(["admin", "compras"]),
  async (req, res) => {
    try {
      const proveedor = await Proveedor.findByPk(req.params.id);
      if (!proveedor) return res.status(404).json({ message: "Proveedor no encontrado" });

      const { rubros, contactos: _c, telefono: _t, ...datos } = req.body;
      const contactos = await contactosDelPedido(req.body, proveedor);
      if (datos.cuit !== undefined) {
        const c = await cuitDelPedido(datos.cuit, proveedor.id);
        if (c.error) return res.status(c.error[0]).json({ message: c.error[1] });
        datos.cuit = c.cuit;
      }
      if (datos.nombre !== undefined) datos.nombre = String(datos.nombre).trim();
      if (contactos) await verificarContactosLibres(proveedor.id, contactos);
      await proveedor.update(datos);
      if (contactos) await guardarContactos(proveedor, contactos);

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

      res.json(await conTodo(proveedor.id));
    } catch (err) {
      if (responderSiContactos(res, err)) return;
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
