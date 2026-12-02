// Sistema de Compras — servidor.
//
// Hasta noviembre de 2026 el circuito de compras (notas de pedido, cotizaciones,
// cuadros comparativos, proveedores, rubros de materiales y glosario) vivía
// dentro del Sistema de Costos, con la misma base y los mismos usuarios. José
// pidió separarlo del todo (29/11/2026): las contadoras y los socios trabajan
// en Costos; jefe de obra y compras, acá. Cada sistema con
// su base, su servidor, su página y sus usuarios, y nadie cruza.
//
// Totalmente aparte de Costos (pedido de José, 30/11/2026): sus propias obras
// (routes/obras.js) y sus propios proveedores; no se pasan datos entre los dos
// sistemas. Compras no ve plata.
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import * as registro from "./utils/registro.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

dotenv.config();

// Antes que nada: que un error sin atrapar deje rastro en el archivo.
registro.atraparNoAtrapados();

import { sequelize } from "./database.js";
import { migrator } from "./umzug.js";
import { avisarEnConsola, puedeEscribirDatos } from "./utils/guardaEsquema.js";
import { empresa } from "./config/empresa.js";
import { metaConfigurado, faltaParaPlantilla } from "./utils/whatsappMeta.js";

// Modelos
import "./models/Usuario.js";
import "./models/Obra.js";
import "./models/Proveedor.js";
import "./models/Rubro.js";
import "./models/ProveedorRubro.js";
import "./models/ItemGlosario.js";
import "./models/NotaPedido.js";
import "./models/NotaPedidoItem.js";
import "./models/Subnota.js";
import "./models/Cotizacion.js";
import "./models/CotizacionItem.js";
import "./models/Associations.js";

// Rutas
import authRoutes from "./routes/auth.js";
import usuariosRoutes from "./routes/usuarios.js";
import obrasRoutes from "./routes/obras.js";
import proveedoresRoutes from "./routes/proveedores.js";
import rubrosRoutes from "./routes/rubros.js";
import glosarioRoutes from "./routes/glosario.js";
import notasPedidoRoutes from "./routes/notasPedido.js";
import cotizacionesRoutes from "./routes/cotizaciones.js";
import whatsappRoutes from "./routes/whatsapp.js";
import { cargarBajas } from "./utils/usuariosDeBaja.js";

const app = express();
const PORT = process.env.PORT || 3002;

app.set("trust proxy", 1);

const isProd = process.env.NODE_ENV === "production";

// La página de Compras la sirve este mismo servidor cuando está compilada
// (compras-frontend/dist): así el sistema es UN servicio en Render (la cuenta
// tiene un tope de servicios). Las reglas de contenido permiten lo que usa la
// página: sus propios archivos, Font Awesome del CDN y las imágenes en memoria
// de los Excel y los PDF.
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        "script-src": ["'self'"],
        "style-src": ["'self'", "https:", "'unsafe-inline'"],
        "font-src": ["'self'", "https:", "data:"],
        "img-src": ["'self'", "data:", "blob:"],
        "connect-src": ["'self'"],
        "frame-ancestors": ["'self'"],
      },
    },
  })
);

// CORS: solo la página de Compras (cuando va en otro servicio; si la sirve este
// mismo servidor, es el mismo origen). La de Costos no tiene nada que pedir acá.
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5175";
const allowedOrigins = [FRONTEND_URL, "http://localhost:5175"];
app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (!isProd) {
        if (/^http:\/\/localhost:\d+$/.test(origin)) return cb(null, true);
        if (/^http:\/\/192\.168\.\d+\.\d+:\d+$/.test(origin)) return cb(null, true);
      }
      if (allowedOrigins.includes(origin)) return cb(null, true);
      return cb(new Error(`CORS bloqueado para origin: ${origin}`));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

// El cuerpo tal cual llegó, solo para los webhooks de WhatsApp: Meta firma esos
// bytes (X-Hub-Signature-256) y la firma no se puede verificar con el JSON ya
// leído.
app.use(express.json({
  verify: (req, res, buf) => { if (String(req.originalUrl || "").startsWith("/api/whatsapp/")) req.rawBody = buf; },
}));

// Rate limit global de la API (freno anti-abuso; el login tiene además su propio límite).
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV === "test" ? 1000000 : 1000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Demasiadas solicitudes. Esperá unos minutos." },
});
app.use("/api", apiLimiter);

// La misma regla que Costos (19/11/2026): fuera de Render y con una base que no
// es local, este servidor solo mira. Entrar sí se puede: el login no cambia datos.
const SOLO_LECTURA = !puedeEscribirDatos();
if (SOLO_LECTURA) {
  console.warn("\n🔒 SOLO LECTURA: la base no es local y esto no es el servidor de Render. Se puede mirar, no cambiar datos.\n");
}
app.use("/api", (req, res, next) => {
  if (!SOLO_LECTURA || ["GET", "HEAD", "OPTIONS"].includes(req.method) || req.path === "/auth/login") return next();
  return res.status(403).json({
    message: "Este servidor está conectado a la base de producción desde afuera de Render y es de solo lectura.",
  });
});

app.use("/api/auth", authRoutes);
app.use("/api/usuarios", usuariosRoutes);
app.use("/api/obras", obrasRoutes);
app.use("/api/proveedores", proveedoresRoutes);
app.use("/api/rubros", rubrosRoutes);
app.use("/api/glosario", glosarioRoutes);
app.use("/api/notas-pedido", notasPedidoRoutes);
app.use("/api/cotizaciones", cotizacionesRoutes);
app.use("/api/whatsapp", whatsappRoutes);

// Para el control de salud de Render (la raíz es la página cuando está compilada).
app.get("/api/salud", (req, res) => res.json({ ok: true, sistema: empresa.sistema }));

const PAGINA = path.join(__dirname, "..", "compras-frontend", "dist");
if (fs.existsSync(path.join(PAGINA, "index.html"))) {
  // Los archivos de la página llevan un código en el nombre que cambia en cada
  // compilación: se guardan en el navegador. La página en sí (index.html), no:
  // si no, después de un despliegue alguien seguiría con la versión vieja.
  app.use(express.static(PAGINA, {
    index: false,
    maxAge: "7d",
    setHeaders: (res, archivo) => { if (archivo.endsWith("index.html")) res.setHeader("Cache-Control", "no-cache"); },
  }));
  app.get(/^\/(?!api(\/|$)).*/, (req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(path.join(PAGINA, "index.html"));
  });
  console.log("🖥  Sirve también la página de Compras (compras-frontend/dist)");
} else {
  app.get("/", (req, res) => res.send(`${empresa.sistema} - Backend funcionando.`));
}

// Manejador global de errores
app.use((err, req, res, next) => {
  registro.registrarErrorHttp(err, req);
  const MULTER = {
    LIMIT_FILE_SIZE: "El archivo es demasiado grande.",
    LIMIT_FILE_COUNT: "Son demasiados archivos de una vez.",
    LIMIT_UNEXPECTED_FILE: "Llegó un archivo que no se esperaba.",
  };
  if (err?.name === "MulterError") {
    return res.status(400).json({ message: MULTER[err.code] || "No se pudo recibir el archivo." });
  }
  if (err?.type === "entity.parse.failed") return res.status(400).json({ message: "Los datos llegaron mal armados." });
  if (err?.type === "entity.too.large") return res.status(413).json({ message: "Lo que se mandó es demasiado grande." });
  const status = err.status || err.statusCode || 500;
  res.status(status).json({
    message: isProd && status >= 500 ? "Error interno del servidor." : (err.message || "Error interno del servidor."),
  });
});

console.log(`🔍 ${empresa.sistema}`);
console.log("   NODE_ENV:", process.env.NODE_ENV || "(no definido)");
console.log("   DB_HOST:", process.env.DB_HOST || "(no definido)", "· DB_NAME:", process.env.DB_NAME || "(no definido)");
console.log("   JWT_SECRET:", process.env.JWT_SECRET ? "✅ definido" : "❌ NO definido");
{
  // El WhatsApp de Meta (utils/whatsappMeta.js). Sin configurar no falla: los
  // pedidos quedan "para mandar a mano" con el link de WhatsApp.
  const faltan = faltaParaPlantilla("pedido");
  console.log("   WHATSAPP (Meta):", !faltan.length ? "✅ configurado" : metaConfigurado() ? `⚠️  falta ${faltan.join(", ")}` : "(no configurado: los pedidos se mandan a mano)");
  if (metaConfigurado()) {
    console.log("   WHATSAPP_APP_SECRET:", process.env.WHATSAPP_APP_SECRET ? "✅ definido" : "❌ NO definido (en producción el webhook de Meta queda cerrado)");
    console.log("   WHATSAPP_VERIFY_TOKEN:", process.env.WHATSAPP_VERIFY_TOKEN ? "✅ definido" : "❌ NO definido (Meta no puede verificar el webhook)");
  }
}
console.log("   ULTRAMSG:", process.env.ULTRAMSG_INSTANCE && process.env.ULTRAMSG_TOKEN ? "✅ configurado" : "(no configurado)");
console.log("   IA (presupuestos):", process.env.ANTHROPIC_API_KEY ? "✅ configurada" : "(no configurada: se cargan a mano)");
console.log("   SMTP_HOST:", process.env.SMTP_HOST || "(no definido)");

if (!process.env.JWT_SECRET) {
  console.error("⛔ JWT_SECRET no está definido.");
  process.exit(1);
}

sequelize
  .authenticate()
  .then(async () => {
    console.log("✅ Conexión a la base de datos OK");
    const guarda = avisarEnConsola();
    if (!guarda.permitido) {
      const pendientes = await migrator.pending();
      if (pendientes.length) {
        console.warn(`⚠️  Hay ${pendientes.length} migración(es) SIN APLICAR en esta base.`);
      }
      return;
    }
    // sync() solo CREA tablas nuevas (nunca altera ni borra las que están). La
    // base de Compras arranca vacía: el primer arranque crea todo, y los datos
    // que estaban en Costos se traen con scripts/traer-de-costos.mjs.
    await sequelize.sync();
    console.log("✅ Tablas sincronizadas");
    const pendientes = await migrator.pending();
    if (pendientes.length) {
      console.log(`🔧 Aplicando ${pendientes.length} migración(es) pendiente(s)...`);
      await migrator.up();
      console.log("✅ Migraciones aplicadas");
    }
  })
  .then(async () => {
    await cargarBajas();
    app.listen(PORT, () => {
      console.log(`✅ Servidor corriendo en puerto ${PORT}`);
    });
  })
  .catch((err) => {
    console.error("⛔ Error de conexión DB:", err.message || err);
    setTimeout(() => process.exit(1), 1000);
  });
