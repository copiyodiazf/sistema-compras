import express from "express";
import rateLimit from "express-rate-limit";
import Usuario from "../models/Usuario.js";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { estaDeBaja } from "../utils/usuariosDeBaja.js";

const router = express.Router();
const SECRET = process.env.JWT_SECRET;

// Los intentos que entran no cuentan: el límite es para quien prueba
// contraseñas, no para quien inicia sesión varias veces en el día.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Demasiados intentos de login. Intentá en 15 minutos." },
});
// Y por email, además de por IP: desde muchas IP se podían probar contraseñas
// contra la misma cuenta sin que el límite por IP lo frenara.
const loginPorEmail = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.body?.email || "").trim().toLowerCase() || "sin-email",
  message: { message: "Demasiados intentos con este usuario. Intentá en 15 minutos." },
});

// Para comparar contra algo cuando el email no existe: si no, la respuesta
// tardaba menos y delataba qué emails son usuarios.
const HASH_FICTICIO = bcrypt.hashSync("no-es-una-contrasena-real", 10);
const NO_COINCIDE = "Email o contraseña incorrectos";

// POST /api/auth/login
router.post("/login", loginLimiter, loginPorEmail, async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password)
      return res.status(400).json({ message: "Email y password son requeridos" });

    const user = await Usuario.findOne({ where: { email }, raw: true });
    // Un solo mensaje para las dos cosas: antes "Usuario no encontrado" y
    // "Contraseña incorrecta" decían cuáles emails existen.
    const match = await bcrypt.compare(String(password), user?.password || HASH_FICTICIO);
    if (!user || !match) return res.status(400).json({ message: NO_COINCIDE });
    // Después de la contraseña, no antes: si no, cualquiera averiguaría qué
    // mails fueron usuarios del sistema.
    if (user.activo === false || user.activo === 0) {
      return res.status(403).json({
        message: "Este usuario fue dado de baja. Si es un error, pedíle a un administrador que lo reactive.",
      });
    }

    const token = jwt.sign(
      { id: user.id, email: user.email, nombre: user.nombre, rol: user.rol },
      SECRET,
      { expiresIn: "8h" }
    );

    // Se devuelven tambien los datos del usuario para que la pantalla no tenga
    // que decodificar el token, y el aviso de contraseña sin cambiar.
    return res.json({
      token,
      usuario: {
        id: user.id,
        nombre: user.nombre,
        email: user.email,
        rol: user.rol,
        debe_cambiar_password: Boolean(user.debe_cambiar_password),
      },
    });
  } catch (error) {
    console.error("Error en /login:", error);
    return res.status(500).json({ message: "Error en el servidor" });
  }
});

export const authMiddleware = (req, res, next) => {
  const authHeader = req.headers["authorization"];
  const token = authHeader && authHeader.split(" ")[1];
  if (!token) return res.status(401).json({ message: "No autorizado" });
  jwt.verify(token, SECRET, (err, decoded) => {
    // 401 y no 403: la pantalla cierra la sesión con 401. Con 403, al vencer
    // las 8 horas quedaba "logueada" mostrando listas vacías.
    if (err) return res.status(401).json({ message: "La sesión venció. Volvé a entrar." });
    // La sesión dura 8 horas: sin esto, alguien dado de baja con el sistema
    // abierto lo seguiría usando hasta que venza.
    if (estaDeBaja(decoded.id)) {
      return res.status(401).json({ message: "Tu usuario fue dado de baja." });
    }
    req.user = decoded;
    next();
  });
};

export default router;