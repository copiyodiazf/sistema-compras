import express from "express";
import bcrypt from "bcryptjs";
import Usuario from "../models/Usuario.js";
import { authMiddleware } from "./auth.js";
import { hasRole } from "../middlewares/authorization.js";
import { marcarBaja } from "../utils/usuariosDeBaja.js";

const router = express.Router();

// Los cuatro roles del Sistema de Compras. Una sola lista: si el alta y el
// cambio de rol tuvieran cada uno la suya, un rol nuevo entraría por una puerta
// y no por la otra. Los roles de Costos (operador, consulta) no existen acá.
export const ROLES = ["admin", "jefe_obra", "control_gestion", "compras"];

// GET /api/usuarios
router.get("/", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const usuarios = await Usuario.findAll({ attributes: { exclude: ["password"] } });
    res.json(usuarios);
  } catch (err) {
    res.status(500).json({ message: "Error al obtener usuarios" });
  }
});

// POST /api/usuarios
router.post("/", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const { nombre, email, password, rol } = req.body;
    if (!nombre || !email || !password)
      return res.status(400).json({ message: "Nombre, email y password son requeridos" });

    const existe = await Usuario.findOne({ where: { email } });
    if (existe) return res.status(400).json({ message: "El email ya está registrado" });

    if (!ROLES.includes(rol)) {
      return res.status(400).json({ message: `Elegí el rol: ${ROLES.join(", ")}.` });
    }
    const hash = await bcrypt.hash(password, 10);
    const rolFinal = rol;
    // Nace marcado: la contraseña la eligió el administrador y viajó por
    // mensaje, así que la sabe más gente que su dueño. El aviso no bloquea,
    // acompaña hasta que la persona la cambia por una suya.
    const usuario = await Usuario.create({
      nombre, email, password: hash, rol: rolFinal,
      debe_cambiar_password: true,
    });

    res.status(201).json({ id: usuario.id, nombre: usuario.nombre, email: usuario.email, rol: usuario.rol });
  } catch (err) {
    res.status(500).json({ message: "Error al crear usuario" });
  }
});

// ── PUT /api/usuarios/mi-password ────────────────────────────────────────
//
// Cada uno cambia LA SUYA. No hay forma de que un administrador le ponga la
// contraseña a otro desde acá, y es a propósito: si el administrador puede
// elegirla, la conoce, y entonces la contraseña deja de identificar a nadie.
//
// Pide la actual aunque la sesión ya esté iniciada. Sin eso, cualquiera que
// encuentre una sesión abierta en una pantalla sin bloquear se queda con la
// cuenta.
router.put("/mi-password", authMiddleware, async (req, res) => {
  try {
    const { actual, nueva } = req.body || {};

    if (!actual || !nueva) {
      return res.status(400).json({ message: "Hacen falta la contraseña actual y la nueva." });
    }
    if (String(nueva).length < 8) {
      return res.status(400).json({
        message: "La contraseña nueva tiene que tener al menos 8 caracteres.",
      });
    }
    if (String(nueva) === String(actual)) {
      return res.status(400).json({ message: "La contraseña nueva es igual a la actual." });
    }

    const usuario = await Usuario.findByPk(req.user.id);
    if (!usuario) return res.status(404).json({ message: "El usuario no existe" });

    const coincide = await bcrypt.compare(String(actual), usuario.password);
    if (!coincide) {
      return res.status(400).json({ message: "La contraseña actual no es correcta." });
    }

    await usuario.update({
      password: await bcrypt.hash(String(nueva), 10),
      debe_cambiar_password: false,
      password_cambiada_at: new Date(),
    });

    res.json({ ok: true, message: "Contraseña cambiada." });
  } catch (error) {
    console.error("Error cambiando la contraseña:", error);
    res.status(500).json({ message: "Error al cambiar la contraseña" });
  }
});

// ── PUT /api/usuarios/:id/rol ────────────────────────────────────────────
//
// El rol SÍ lo cambia un administrador, a diferencia de la contraseña. Son
// dos cosas distintas aunque vivan en la misma pantalla: el rol es
// información de la empresa —quién puede hacer qué— y le corresponde a quien
// la administra. La contraseña es de la persona, y si el administrador la
// puede elegir, la conoce, y deja de identificar a nadie.
//
// Antes esto no existía y la única forma de corregir un rol era borrar la
// cuenta y volver a crearla. Catorce tablas guardan `creado_por_id`: borrar
// se lleva puesto el rastro de quién cargó cada gasto, cada pago y cada
// asiento.
router.put("/:id/rol", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const { rol } = req.body || {};
    if (!ROLES.includes(rol)) {
      return res.status(400).json({
        message: `Rol inválido. Los válidos son: ${ROLES.join(", ")}.`,
      });
    }

    const usuario = await Usuario.findByPk(req.params.id);
    if (!usuario) return res.status(404).json({ message: "Usuario no encontrado" });

    // Nadie se cambia el rol a sí mismo. Un administrador que se baja solo a
    // "consulta" pierde la pantalla desde la que podría volver a subirse, y
    // hay que arreglarlo desde la base.
    if (Number(usuario.id) === Number(req.user.id)) {
      return res.status(400).json({
        message: "No podés cambiar tu propio rol. Pedíselo a otro administrador.",
      });
    }

    if (usuario.rol === rol) {
      return res.json({
        id: usuario.id, nombre: usuario.nombre, email: usuario.email, rol: usuario.rol,
        message: `${usuario.nombre} ya era ${rol}: no se cambió nada.`,
      });
    }

    // Un sistema sin ningún administrador no se puede administrar: no habría
    // quien dé de alta a nadie, ni quien devuelva el rol que se acaba de
    // sacar. Se arregla entrando a la base, y eso no puede ser el plan.
    if (usuario.rol === "admin" && rol !== "admin") {
      const admins = await Usuario.count({ where: { rol: "admin" } });
      if (admins <= 1) {
        return res.status(400).json({
          message:
            "Es el único administrador que queda. Nombrá a otro antes de " +
            "sacarle el rol, o el sistema se queda sin quien lo administre.",
        });
      }
    }

    const anterior = usuario.rol;
    await usuario.update({ rol });

    // El rol viaja dentro del token, así que la sesión que ya está abierta
    // sigue con el rol viejo hasta que caduque. Se dice acá para que nadie
    // crea que el cambio no funcionó.
    res.json({
      id: usuario.id, nombre: usuario.nombre, email: usuario.email, rol: usuario.rol,
      message:
        `${usuario.nombre} pasó de ${anterior} a ${rol}. ` +
        "Si tiene la sesión abierta, tiene que salir y volver a entrar para que le tome el cambio.",
    });
  } catch (err) {
    console.error("Error cambiando el rol:", err);
    res.status(500).json({ message: "Error al cambiar el rol" });
  }
});

// PUT /api/usuarios/:id — corregir el nombre o el email.
//
// Cada registro guarda solo el número del usuario y busca el nombre al
// mostrarlo, así que corregirlo acá lo corrige también en todo lo que ya
// cargó. La contraseña NO se toca desde acá: cada uno cambia la suya, para
// que el administrador nunca la conozca (ver /mi-password).
const EMAIL_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

router.put("/:id", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const usuario = await Usuario.findByPk(req.params.id);
    if (!usuario) return res.status(404).json({ message: "Usuario no encontrado" });

    const cambios = {};
    if (req.body.nombre !== undefined) {
      const nombre = String(req.body.nombre || "").trim();
      if (nombre.length < 2) return res.status(400).json({ message: "Falta el nombre." });
      cambios.nombre = nombre;
    }
    if (req.body.email !== undefined) {
      const email = String(req.body.email || "").trim().toLowerCase();
      if (!EMAIL_VALIDO.test(email)) return res.status(400).json({ message: "El email no es válido." });
      const otro = await Usuario.findOne({ where: { email } });
      if (otro && otro.id !== usuario.id) {
        return res.status(409).json({ message: `Ese email ya lo usa ${otro.nombre}.` });
      }
      cambios.email = email;
    }
    if (!Object.keys(cambios).length) return res.status(400).json({ message: "No hay nada que cambiar." });

    const cambiaEmail = cambios.email && cambios.email !== usuario.email;
    await usuario.update(cambios);
    res.json({
      id: usuario.id, nombre: usuario.nombre, email: usuario.email, rol: usuario.rol,
      // El email es con lo que entra: si cambió, tiene que saberlo.
      message: cambiaEmail
        ? `Listo. Desde ahora ${usuario.nombre} entra con ${usuario.email}: avisale.`
        : "Listo.",
    });
  } catch (err) {
    console.error("Error editando el usuario:", err);
    res.status(500).json({ message: "Error al guardar los cambios" });
  }
});

// DELETE /api/usuarios/:id — da de baja, no borra.
//
// Borrar se llevaba en cascada las notas de pedido del usuario y dejaba sin
// autor cada gasto que cargó, cada período que cerró y cada asiento que
// confirmó. Dado de baja no entra más —ni con la sesión abierta—, pero la
// historia sigue diciendo quién hizo qué.
router.delete("/:id", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const usuario = await Usuario.findByPk(req.params.id);
    if (!usuario) return res.status(404).json({ message: "Usuario no encontrado" });
    if (Number(usuario.id) === Number(req.user?.id)) {
      return res.status(400).json({ message: "No podés darte de baja a vos mismo: pedile a otro administrador." });
    }
    // El candado de verdad es este, no ser el usuario número 1: sin ningún
    // administrador activo nadie podría crear usuarios ni reactivar a nadie.
    if (usuario.rol === "admin") {
      const otros = await Usuario.count({ where: { rol: "admin", activo: true } });
      if (otros <= 1) {
        return res.status(400).json({ message: "Es el último administrador activo: sin él nadie podría administrar el sistema." });
      }
    }
    await usuario.update({ activo: false, dado_de_baja_at: new Date() });
    marcarBaja(usuario.id, true);
    res.json({ message: `${usuario.nombre} fue dado de baja. Si tenía el sistema abierto, quedó afuera.` });
  } catch (err) {
    console.error("Error dando de baja al usuario:", err);
    res.status(500).json({ message: "Error al dar de baja al usuario" });
  }
});

// POST /api/usuarios/:id/reactivar
router.post("/:id/reactivar", authMiddleware, hasRole(["admin"]), async (req, res) => {
  try {
    const usuario = await Usuario.findByPk(req.params.id);
    if (!usuario) return res.status(404).json({ message: "Usuario no encontrado" });
    await usuario.update({ activo: true, dado_de_baja_at: null });
    marcarBaja(usuario.id, false);
    res.json({ message: `${usuario.nombre} puede volver a entrar.` });
  } catch (err) {
    console.error("Error reactivando al usuario:", err);
    res.status(500).json({ message: "Error al reactivar al usuario" });
  }
});

export default router;