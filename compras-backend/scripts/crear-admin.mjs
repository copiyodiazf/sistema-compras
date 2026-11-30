// El primer administrador del Sistema de Compras.
//
// Los administradores de Costos no pasan a Compras (nadie cruza), así que la
// base de Compras arranca sin nadie que pueda dar de alta usuarios. Esto crea
// uno, con una contraseña provisoria que se muestra UNA vez en esta pantalla:
// al entrar, el sistema le pide cambiarla.
//
//   node scripts/crear-admin.mjs "Nombre y apellido" email@empresa.com [--env .env.mudanza]
//
// Con el .env (o el archivo de --env) apuntando a la base de Compras. Si el email ya existe, no hace nada.
import dotenv from "dotenv";
import crypto from "crypto";
import bcrypt from "bcryptjs";

// Con --env <archivo>, los datos de la base salen de ese archivo (.env.mudanza).
const iEnv = process.argv.indexOf("--env");
dotenv.config(iEnv > 0 ? { path: process.argv[iEnv + 1], override: true } : {});
const { sequelize } = await import("../database.js");
const { default: Usuario } = await import("../models/Usuario.js");

const sueltos = process.argv.slice(2).filter((a, i, todos) => a !== "--env" && todos[i - 1] !== "--env");
const [nombre, email] = sueltos.map((s) => String(s || "").trim());
if (!nombre || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || "")) {
  console.error('Uso: node scripts/crear-admin.mjs "Nombre y apellido" email@empresa.com');
  process.exit(1);
}
const ya = await Usuario.findOne({ where: { email: email.toLowerCase() } });
if (ya) {
  console.log(`Ya existe ${ya.nombre} (${ya.rol}${ya.activo ? "" : ", de baja"}) con ese email: no se cambió nada.`);
  await sequelize.close();
  process.exit(0);
}
const provisoria = crypto.randomBytes(9).toString("base64url");
await Usuario.create({
  nombre, email: email.toLowerCase(), password: await bcrypt.hash(provisoria, 10), rol: "admin", debe_cambiar_password: true,
});
console.log(`\n✅ ${nombre} es administrador del Sistema de Compras.`);
console.log(`   Entra con ${email.toLowerCase()} y la contraseña provisoria:  ${provisoria}`);
console.log("   Se muestra solo esta vez. Al entrar, el sistema le pide cambiarla.\n");
await sequelize.close();
