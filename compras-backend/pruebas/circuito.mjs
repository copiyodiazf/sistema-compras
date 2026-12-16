// El circuito entero del Sistema de Compras, contra su propio servidor y una
// base de prueba recién creada (pruebas/correr.mjs). Este servidor NO tiene el
// WhatsApp configurado (como producción hoy): los pedidos quedan "para mandar a
// mano". La IA es la de mentira de pruebas/simuladores.mjs.
//
// Lo que más importa:
//   - cada rol hace lo suyo y nada más (y los roles de Costos no existen acá);
//   - las obras son de Compras: las dan de alta el administrador y el jefe de
//     obra; una cerrada no recibe pedidos; una con notas no se borra;
//   - la nota recorre borrador → enviada (dividida en subnotas) → en cotización
//     → cerrada, y Compras la puede devolver al jefe sin que quede trabada;
//   - cuadros por subnota: gana el menor total final, con el mismo criterio de IVA;
//   - recotización con historial; adjudicar por subnota cierra la nota;
//   - con Costos no se comparte nada: ni obras ni proveedores.
import bcrypt from "bcryptjs";
import { sequelize } from "../database.js";
import Usuario from "../models/Usuario.js";
import { simuladorIA, lectura, precio, presupuesto } from "./simuladores.mjs";

const API = process.env.API_BASE;
const WEBHOOK = process.env.ULTRAMSG_WEBHOOK_TOKEN;
const ia = await simuladorIA(Number(process.env.SIMULADOR_IA_PUERTO));

let ok = 0, fail = 0;
const check = (n, c, d = "") => { if (c) { console.log(`  ✅ ${n}`); ok++; } else { console.log(`  ❌ ${n} ${d}`); fail++; } };
const pedir = async (m, ruta, body, tk, cabeceras = {}) => {
  const r = await fetch(API + ruta, {
    method: m, headers: { ...(tk ? { Authorization: `Bearer ${tk}` } : {}), "Content-Type": "application/json", ...cabeceras },
    body: body ? JSON.stringify(body) : undefined,
  });
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, data: d };
};
const subir = async (ruta, archivos, campos, tk) => {
  const f = new FormData();
  for (const a of archivos) f.append("archivos", new Blob([a.buffer], { type: a.tipo }), a.nombre);
  for (const [k, v] of Object.entries(campos || {})) f.append(k, v);
  const r = await fetch(API + ruta, { method: "POST", headers: { Authorization: `Bearer ${tk}` }, body: f });
  let d = null; try { d = await r.json(); } catch {}
  return { status: r.status, data: d };
};
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const corto = (x) => JSON.stringify(x)?.slice(0, 700);

// ── Usuarios de prueba (en la base de prueba, que se borra al final) ────────
await sequelize.sync();
const CLAVE_USUARIO = "clave-de-prueba-123";
const hash = await bcrypt.hash(CLAVE_USUARIO, 10);
const gente = { admin: "admin", jefe: "jefe_obra", jefe2: "jefe_obra", gestion: "control_gestion", compras: "compras" };
for (const [quien, rol] of Object.entries(gente)) {
  await Usuario.create({ nombre: `Prueba ${quien}`, email: `${quien}@prueba.com`, password: hash, rol });
}
await Usuario.create({ nombre: "De baja", email: "baja@prueba.com", password: hash, rol: "compras", activo: false });
await sequelize.close();

console.log("\n── Entrar");
const T = {};
for (const quien of Object.keys(gente)) {
  const r = await pedir("POST", "/auth/login", { email: `${quien}@prueba.com`, password: CLAVE_USUARIO });
  T[quien] = r.data?.token;
}
check("cada uno entra con su email y su contraseña", Object.values(T).every(Boolean));
check("con la contraseña mal, no", (await pedir("POST", "/auth/login", { email: "jefe@prueba.com", password: "otra-cosa-123" })).status === 400);
check("dado de baja, no", (await pedir("POST", "/auth/login", { email: "baja@prueba.com", password: CLAVE_USUARIO })).status === 403);

console.log("\n── Usuarios (solo el administrador, y solo roles de compras)");
check("el jefe de obra no ve los usuarios", (await pedir("GET", "/usuarios", null, T.jefe)).status === 403);
const opr = await pedir("POST", "/usuarios", { nombre: "Contadora", email: "conta@prueba.com", password: "provisoria-123", rol: "operator" }, T.admin);
check("no se puede crear un operador (es un rol de Costos)", opr.status === 400, corto(opr));
const sinRol = await pedir("POST", "/usuarios", { nombre: "Sin rol", email: "sinrol@prueba.com", password: "provisoria-123" }, T.admin);
check("sin rol tampoco: hay que elegirlo", sinRol.status === 400);
const nuevo = await pedir("POST", "/usuarios", { nombre: "Compras Dos", email: "compras2@prueba.com", password: "provisoria-123", rol: "compras" }, T.admin);
check("un usuario de compras se da de alta", nuevo.status === 201, corto(nuevo));
check("ni se pasa a nadie a un rol de Costos", (await pedir("PUT", `/usuarios/${nuevo.data?.id}/rol`, { rol: "viewer" }, T.admin)).status === 400);

console.log("\n── Las obras son de Compras");
const norte = await pedir("POST", "/obras", { nombre: "  Obra   Norte " }, T.jefe);
check("el jefe de obra da de alta una obra (con el nombre prolijo)", norte.status === 201 && norte.data?.nombre === "Obra Norte", corto(norte));
const cerrada = await pedir("POST", "/obras", { nombre: "Obra Cerrada" }, T.admin);
check("el administrador también", cerrada.status === 201);
check("compras no da de alta obras", (await pedir("POST", "/obras", { nombre: "Otra" }, T.compras)).status === 403);
check("control de gestión tampoco", (await pedir("POST", "/obras", { nombre: "Otra" }, T.gestion)).status === 403);
check("sin nombre, no", (await pedir("POST", "/obras", { nombre: " " }, T.jefe)).status === 400);
check("con un nombre que ya está (sin importar mayúsculas), no", (await pedir("POST", "/obras", { nombre: "obra norte" }, T.jefe)).status === 409);
const OBRA = norte.data?.id, CERRADA = cerrada.data?.id;
check("se cierra", (await pedir("PUT", `/obras/${CERRADA}`, { activa: false }, T.jefe)).data?.activa === false);
const activas = await pedir("GET", "/obras", null, T.compras);
check("para pedir, solo las abiertas (y las ven todos)", activas.status === 200 && activas.data?.length === 1 && activas.data[0].id === OBRA, corto(activas.data));
const renombre = await pedir("PUT", `/obras/${OBRA}`, { nombre: "Obra Norte - Etapa 1" }, T.jefe);
check("se corrige el nombre", renombre.data?.nombre === "Obra Norte - Etapa 1");
check("no se le pone el nombre de otra", (await pedir("PUT", `/obras/${OBRA}`, { nombre: "OBRA CERRADA" }, T.jefe)).status === 409);
check("sin sesión, las obras no se ven", (await pedir("GET", "/obras")).status === 401);
const errata = await pedir("POST", "/obras", { nombre: "Cargada por error" }, T.jefe);
check("el jefe de obra no borra", (await pedir("DELETE", `/obras/${errata.data?.id}`, null, T.jefe)).status === 403);
check("el administrador borra una sin notas", (await pedir("DELETE", `/obras/${errata.data?.id}`, null, T.admin)).status === 200);

console.log("\n── Proveedores");
const alta = await pedir("POST", "/proveedores", { nombre: "Corralón Prueba", cuit: "20-12345678-6", telefono: "5493850000001" }, T.compras);
check("compras da de alta un proveedor con CUIT (se guarda sin guiones)", alta.status === 201 && alta.data?.cuit === "20123456786", corto(alta.data));
check("control de gestión no da de alta proveedores", (await pedir("POST", "/proveedores", { nombre: "Otro" }, T.gestion)).status === 403);
check("el jefe de obra no los ve", (await pedir("GET", "/proveedores", null, T.jefe)).status === 403);
const sinCuit = await pedir("POST", "/proveedores", { nombre: "Ferretería sin CUIT", telefono: "5493850000002" }, T.compras);
check("compras da de alta uno sin CUIT", sinCuit.status === 201);
check("con el CUIT mal, no", (await pedir("POST", "/proveedores", { nombre: "CUIT malo", cuit: "20123456785" }, T.compras)).status === 400);
check("con un CUIT que ya está, no", (await pedir("POST", "/proveedores", { nombre: "Repetido", cuit: "20-12345678-6" }, T.compras)).status === 409);
check("no hay listado para compartir con Costos", (await pedir("GET", "/proveedores/compartidos", null, T.compras)).status === 404);
check("ni nada que traer de Costos", (await pedir("POST", "/proveedores/sincronizar", null, T.compras)).status === 404);
const corralon = alta.data, ferreteria = sinCuit.data;

console.log("\n── Varios teléfonos por proveedor (José, 15/12/2026)");
const lb = await pedir("POST", "/proveedores", { nombre: "Lo Bruno Prueba", contactos: [
  { nombre: "Gimena", telefono: "+54 9 3855 23-7200", principal: true }, { nombre: "Analía", telefono: "3856886705" },
] }, T.compras);
check("un proveedor se da de alta con dos teléfonos, el principal primero",
  lb.status === 201 && lb.data?.contactos?.length === 2 && lb.data.contactos[0].nombre === "Gimena" && lb.data.contactos[0].principal === true, corto(lb.data));
check("y el principal queda como el teléfono del proveedor (a ese le sale el pedido)", lb.data?.telefono === "+54 9 3855 23-7200", corto(lb.data?.telefono));
const otroConEse = await pedir("POST", "/proveedores", { nombre: "Otro", contactos: [{ telefono: "0385 15 688-6705" }] }, T.compras);
check("el mismo WhatsApp no puede ser de dos proveedores (aunque esté escrito distinto)", otroConEse.status === 409 && /Lo Bruno Prueba/.test(otroConEse.data?.message || ""), corto(otroConEse));
check("ni el de un proveedor cargado antes (su teléfono suelto)", (await pedir("POST", "/proveedores", { nombre: "Otro", telefono: "5493850000001" }, T.compras)).status === 409);
check("un número que no es de WhatsApp, no", (await pedir("POST", "/proveedores", { nombre: "Otro", contactos: [{ telefono: "123" }] }, T.compras)).status === 400);
check("el mismo dos veces en la lista, no", (await pedir("PUT", `/proveedores/${lb.data?.id}`, { contactos: [{ telefono: "3856886705" }, { telefono: "+5493856886705" }] }, T.compras)).status === 400);
let lb2 = await pedir("PUT", `/proveedores/${lb.data?.id}`, { contactos: [
  { nombre: "Gimena", telefono: "+54 9 3855 23-7200" }, { nombre: "Analía", telefono: "3856886705", principal: true }, { nombre: "Logística", telefono: "3854891024" },
] }, T.compras);
check("se cambia el principal y se suma otro", lb2.status === 200 && lb2.data?.telefono === "3856886705" && lb2.data?.contactos?.length === 3 && lb2.data.contactos[0].nombre === "Analía", corto(lb2.data));
lb2 = await pedir("PUT", `/proveedores/${lb.data?.id}`, { telefono: "3855237200" }, T.compras);
check("con el teléfono suelto (como antes): si ya es uno de sus teléfonos, ese pasa a ser el principal",
  lb2.status === 200 && lb2.data?.telefono === "+54 9 3855 23-7200" && lb2.data?.contactos?.length === 3 && lb2.data.contactos[0].nombre === "Gimena" && lb2.data.contactos.filter((c) => c.principal).length === 1, corto(lb2.data?.contactos));
lb2 = await pedir("PUT", `/proveedores/${lb.data?.id}`, { telefono: "3855000999" }, T.compras);
check("y si es otro, el principal cambia de número (con su nombre) y los demás quedan",
  lb2.status === 200 && lb2.data?.telefono === "3855000999" && lb2.data?.contactos?.length === 3 && lb2.data.contactos[0].nombre === "Gimena", corto(lb2.data?.contactos));
lb2 = await pedir("PUT", `/proveedores/${lb.data?.id}`, { nombre: "Lo Bruno Prueba S.A." }, T.compras);
check("corregir otra cosa no toca los teléfonos", lb2.data?.contactos?.length === 3 && lb2.data?.telefono === "3855000999", corto(lb2.data));
const listaProv = (await pedir("GET", "/proveedores", null, T.compras)).data || [];
check("el listado trae los teléfonos de cada uno (y uno de antes, su teléfono como principal)",
  listaProv.find((p) => p.id === lb.data?.id)?.contactos?.length === 3 && listaProv.find((p) => p.id === corralon?.id)?.contactos?.[0]?.principal === true, corto(listaProv.find((p) => p.id === corralon?.id)));

console.log("\n── Rubros");
const rubro = await pedir("POST", "/rubros", { nombre: "Áridos de prueba" }, T.admin);
check("el administrador crea un rubro", rubro.status === 201 || rubro.status === 200, corto(rubro));
check("compras no", (await pedir("POST", "/rubros", { nombre: "Otro" }, T.compras)).status === 403);
const ARIDOS = rubro.data?.id;
const ELECTRICOS = (await pedir("POST", "/rubros", { nombre: "Eléctricos de prueba" }, T.admin)).data?.id;
const PINTURAS = (await pedir("POST", "/rubros", { nombre: "Pinturas de prueba" }, T.admin)).data?.id;
// Áridos: cuatro proveedores (uno sin teléfono), para ver cuáles se proponen.
// El teléfono de la ferretería, escrito como lo carga una persona.
await pedir("PUT", `/proveedores/${corralon?.id}`, { rubros: [ARIDOS] }, T.compras);
await pedir("PUT", `/proveedores/${ferreteria?.id}`, { telefono: "+54 9 385 000-0002", rubros: [ELECTRICOS] }, T.compras);
const alfa = (await pedir("POST", "/proveedores", { nombre: "Arenera Alfa", telefono: "0385 15 400-0003", rubros: [ARIDOS] }, T.compras)).data;
const beta = (await pedir("POST", "/proveedores", { nombre: "Barraca Beta", telefono: "3854000004", rubros: [ARIDOS] }, T.compras)).data;
const sinTel = (await pedir("POST", "/proveedores", { nombre: "Áridos Sin Teléfono", rubros: [ARIDOS] }, T.compras)).data;
check("los proveedores quedan con sus rubros", !!(alfa?.id && beta?.id && sinTel?.id));

console.log("\n── La nota de pedido");
const items = [
  { rubro_id: ARIDOS, descripcion: "Arena gruesa", cantidad: 6, unidad: "m3" },
  { rubro_id: ARIDOS, descripcion: "Piedra 6-20", cantidad: 4, unidad: "m3" },
  { rubro_id: ELECTRICOS, descripcion: "Cable 2,5 mm", cantidad: 100, unidad: "m" },
  { rubro_id: PINTURAS, descripcion: "Látex blanco 20 l", cantidad: 2, unidad: "lata" },
];
check("a una obra cerrada no se le piden materiales", (await pedir("POST", "/notas-pedido", { fecha: "2026-12-01", obra_id: CERRADA, items }, T.jefe)).status === 400);
check("a una que no existe tampoco", (await pedir("POST", "/notas-pedido", { fecha: "2026-12-01", obra_id: 999999, items }, T.jefe)).status === 400);
check("compras no crea notas", (await pedir("POST", "/notas-pedido", { fecha: "2026-12-01", obra_id: OBRA, items }, T.compras)).status === 403);
const nota = await pedir("POST", "/notas-pedido", { numero: "NP-1999-0001", fecha: "2026-12-01", obra_id: OBRA, items }, T.jefe);
check("el jefe de obra la crea, numerada", nota.status === 201 && /^NP-\d{4}-\d{4}$/.test(nota.data?.numero || ""), corto(nota.data));
check("el número lo pone el servidor al guardar (el de la pantalla no se usa)", nota.data?.numero !== "NP-1999-0001");
const id = nota.data?.id, NUM = nota.data?.numero;
check("el otro jefe de obra no la ve", (await pedir("GET", `/notas-pedido/${id}`, null, T.jefe2)).status === 403);
check("en borrador no se autoriza", (await pedir("PUT", `/notas-pedido/${id}/autorizar`, {}, T.compras)).status === 400);

console.log("\n── El jefe de obra la manda a Compras (sin Control de Gestión)");
const env = await pedir("PUT", `/notas-pedido/${id}/enviar`, {}, T.jefe);
check("queda enviada a Compras", env.status === 200 && env.data?.nota?.estado === "enviada", corto(env));
check("y dividida en una subnota por rubro", env.data?.subnotas === 3, corto(env.data));
check("el jefe ya no la edita (está en Compras)", (await pedir("PUT", `/notas-pedido/${id}`, { items }, T.jefe)).status === 400);
check("control de gestión ya no autoriza", (await pedir("PUT", `/notas-pedido/${id}/autorizar`, {}, T.gestion)).status === 403);
check("el jefe de obra tampoco", (await pedir("PUT", `/notas-pedido/${id}/autorizar`, {}, T.jefe)).status === 403);
check("Compras la ve entre las enviadas", ((await pedir("GET", "/notas-pedido?estado=enviada", null, T.compras)).data || []).some((n) => n.id === id));

const verSub = async (tk = T.compras) => (await pedir("GET", `/notas-pedido/${id}/subnotas`, null, tk)).data;
let vista = await verSub();
const subDe = (desc) => vista?.subnotas?.find((s) => s.items.some((i) => i.descripcion === desc));
check("cada subnota con su código <número>-<n> y el nombre del rubro",
  JSON.stringify(vista?.subnotas?.map((s) => [s.codigo, s.nombre])) === JSON.stringify([[`${NUM}-1`, "Áridos de prueba"], [`${NUM}-2`, "Eléctricos de prueba"], [`${NUM}-3`, "Pinturas de prueba"]]), corto(vista?.subnotas));
check("los renglones de un mismo rubro van juntos", subDe("Arena gruesa")?.id === subDe("Piedra 6-20")?.id && subDe("Arena gruesa")?.items.length === 2);
const provAridos = subDe("Arena gruesa")?.proveedores?.map((p) => p.nombre) || [];
check("de entrada, hasta 5 proveedores del rubro: primero los que tienen teléfono (después por nombre)",
  JSON.stringify(provAridos) === JSON.stringify(["Arenera Alfa", "Barraca Beta", "Corralón Prueba", "Áridos Sin Teléfono"]), corto(provAridos));
check("quedan por enviar", subDe("Arena gruesa")?.proveedores?.every((p) => p.estado === "por_enviar" && p.envio_estado === "sin_enviar"));
check("un rubro sin proveedores queda con la subnota sin proveedores", subDe("Látex blanco 20 l")?.proveedores?.length === 0);

console.log("\n── Compras se la devuelve al jefe (no queda trabada)");
check("sin motivo, no", (await pedir("PUT", `/notas-pedido/${id}/rechazar`, { motivo_rechazo: "  " }, T.compras)).status === 400);
const rech = await pedir("PUT", `/notas-pedido/${id}/rechazar`, { motivo_rechazo: "Falta la medida del cable" }, T.compras);
check("con motivo, la devuelve", rech.status === 200 && rech.data?.nota?.estado === "rechazada", corto(rech));
const vistaJefe = await pedir("GET", `/notas-pedido/${id}`, null, T.jefe);
check("el jefe ve el motivo", vistaJefe.data?.estado === "rechazada" && vistaJefe.data?.motivo_rechazo === "Falta la medida del cable");
check("las subnotas se deshacen", (await verSub())?.subnotas?.length === 0);
const corregida = items.map((i) => (i.descripcion === "Cable 2,5 mm" ? { ...i, descripcion: "Cable 2,5 mm unipolar" } : i));
check("el jefe la corrige", (await pedir("PUT", `/notas-pedido/${id}`, { fecha: "2026-12-01", items: corregida }, T.jefe)).status === 200);
const reenv = await pedir("PUT", `/notas-pedido/${id}/enviar`, {}, T.jefe);
check("y la vuelve a mandar: otra vez dividida", reenv.status === 200 && reenv.data?.nota?.estado === "enviada" && reenv.data?.subnotas === 3, corto(reenv));

console.log("\n── La vista previa de Compras");
vista = await verSub();
const S1 = subDe("Arena gruesa"), S2 = subDe("Cable 2,5 mm unipolar"), S3 = subDe("Látex blanco 20 l");
const ARENA = S1?.items.find((i) => i.descripcion === "Arena gruesa")?.id;
const PIEDRA = S1?.items.find((i) => i.descripcion === "Piedra 6-20")?.id;
const CABLE = S2?.items[0]?.id, LATEX = S3?.items[0]?.id;
const aut1 = await pedir("PUT", `/notas-pedido/${id}/autorizar`, {}, T.compras);
check("no se autoriza con una subnota sin proveedores (y dice cuál)", aut1.status === 400 && aut1.data?.message?.includes(`${NUM}-3`), corto(aut1));
const s4 = await pedir("POST", `/notas-pedido/${id}/subnotas`, { nombre: "Piedra partida" }, T.compras);
check("se crea una subnota nueva, con el código que sigue", s4.status === 201 && s4.data?.codigo === `${NUM}-4`, corto(s4));
const S4 = s4.data;
const mover = await pedir("PUT", `/notas-pedido/${id}/renglones/${PIEDRA}`, { subnota_id: S4?.id }, T.compras);
check("se mueve un renglón a otra subnota", mover.status === 200, corto(mover));
vista = await verSub();
check("y queda en la nueva", subDe("Piedra 6-20")?.id === S4?.id && subDe("Arena gruesa")?.items.length === 1);
check("el jefe de obra no mueve renglones", (await pedir("PUT", `/notas-pedido/${id}/renglones/${ARENA}`, { subnota_id: S4?.id }, T.jefe)).status === 403);
check("a una subnota de otra nota, no", (await pedir("PUT", `/notas-pedido/${id}/renglones/${ARENA}`, { subnota_id: 999999 }, T.compras)).status === 404);
const ren = await pedir("PUT", `/notas-pedido/${id}/subnotas/${S2?.id}`, { nombre: "Cables y eléctricos" }, T.compras);
check("se renombra una subnota", ren.status === 200 && ren.data?.nombre === "Cables y eléctricos");
check("una subnota con renglones no se borra", (await pedir("DELETE", `/notas-pedido/${id}/subnotas/${S2?.id}`, null, T.compras)).status === 400);
const s5 = await pedir("POST", `/notas-pedido/${id}/subnotas`, { nombre: "Vacía" }, T.compras);
const s6 = await pedir("POST", `/notas-pedido/${id}/subnotas`, { nombre: "Otra vacía" }, T.compras);
check("una vacía sí", (await pedir("DELETE", `/notas-pedido/${id}/subnotas/${s5.data?.id}`, null, T.compras)).status === 200);
vista = await verSub();
check("y los números se acomodan (sin huecos)", vista?.subnotas?.find((s) => s.id === s6.data?.id)?.codigo === `${NUM}-5`, corto(vista?.subnotas?.map((s) => s.codigo)));
await pedir("DELETE", `/notas-pedido/${id}/subnotas/${s6.data?.id}`, null, T.compras);
const agrega = await pedir("POST", `/notas-pedido/${id}/subnotas/${S4?.id}/proveedores`, { proveedor_id: corralon?.id }, T.compras);
check("se agrega un proveedor a una subnota", agrega.status === 201, corto(agrega));
const otroRubro = await pedir("POST", `/notas-pedido/${id}/subnotas/${S3?.id}/proveedores`, { proveedor_id: ferreteria?.id }, T.compras);
check("cualquier proveedor activo, aunque no sea del rubro", otroRubro.status === 201, corto(otroRubro));
check("el mismo dos veces, no", (await pedir("POST", `/notas-pedido/${id}/subnotas/${S4?.id}/proveedores`, { proveedor_id: corralon?.id }, T.compras)).status === 409);
check("se saca un proveedor", (await pedir("DELETE", `/notas-pedido/${id}/subnotas/${S1?.id}/proveedores/${beta?.id}`, null, T.compras)).status === 200);
check("y otro: pueden quedar menos de los propuestos", (await pedir("DELETE", `/notas-pedido/${id}/subnotas/${S1?.id}/proveedores/${sinTel?.id}`, null, T.compras)).status === 200);
vista = await verSub();
check("la subnota de la arena queda con los dos que siguen", JSON.stringify(subDe("Arena gruesa")?.proveedores?.map((p) => p.nombre)) === JSON.stringify(["Arenera Alfa", "Corralón Prueba"]));

console.log("\n── Autorizar y enviar (con el WhatsApp sin configurar)");
const aut = await pedir("PUT", `/notas-pedido/${id}/autorizar`, {}, T.compras);
check("Compras autoriza: la nota pasa a en cotización", aut.status === 200 && aut.data?.nota?.estado === "en_cotizacion", corto(aut));
const aMano = aut.data?.pedidos?.a_mano || [];
check("sale un pedido por subnota y proveedor, y sin WhatsApp quedan todos para mandar a mano", aMano.length === 5 && !aut.data?.pedidos?.enviados?.length && !aut.data?.pedidos?.fallidos?.length, corto(aut.data?.pedidos));
const deAlfa = aMano.find((p) => p.proveedor === "Arenera Alfa");
check("con el link de WhatsApp al número normalizado (sin el 0 ni el 15) y el texto armado con el código",
  deAlfa?.link?.startsWith("https://wa.me/5493854000003?text=") && decodeURIComponent(deAlfa.link).includes(`${NUM}-1`) && deAlfa?.texto?.includes("Arena gruesa"), corto(deAlfa));
check("y dice por qué", /no está configurado/.test(aut.data?.message || ""), aut.data?.message);
vista = await verSub();
const cotDe = (desc, prov) => subDe(desc)?.proveedores?.find((p) => p.proveedor_id === prov);
check("cada pedido queda esperando respuesta, para mandar a mano",
  vista.subnotas.every((s) => s.estado === "cotizando" && s.proveedores.every((p) => p.estado === "pendiente" && p.envio_estado === "para_mandar_a_mano" && p.a_mano?.link)), corto(vista.subnotas));
const C_ALFA = cotDe("Arena gruesa", alfa?.id)?.cotizacion_id, C_CORR1 = cotDe("Arena gruesa", corralon?.id)?.cotizacion_id;
const C_CORR4 = cotDe("Piedra 6-20", corralon?.id)?.cotizacion_id, C_FER2 = cotDe("Cable 2,5 mm unipolar", ferreteria?.id)?.cotizacion_id;
const C_FER3 = cotDe("Látex blanco 20 l", ferreteria?.id)?.cotizacion_id;
const pdf = await fetch(`${API}/cotizaciones/${C_ALFA}/pdf`, { headers: { Authorization: `Bearer ${T.compras}` } });
const bytes = Buffer.from(await pdf.arrayBuffer());
check("el PDF de la subnota se baja para mandarlo a mano", pdf.status === 200 && /pdf/.test(pdf.headers.get("content-type")) && bytes.slice(0, 4).toString() === "%PDF");
check("el jefe de obra no baja el PDF del pedido", (await fetch(`${API}/cotizaciones/${C_ALFA}/pdf`, { headers: { Authorization: `Bearer ${T.jefe}` } })).status === 403);
check("Compras avisa que lo mandó a mano", (await pedir("PUT", `/cotizaciones/${C_ALFA}/enviado-a-mano`, {}, T.compras)).status === 200);
check("y queda anotado", cotDe("Arena gruesa", alfa?.id) && (await verSub()).subnotas.find((s) => s.id === S1.id).proveedores.find((p) => p.cotizacion_id === C_ALFA)?.envio_estado === "a_mano");
const uno = await pedir("POST", `/notas-pedido/${id}/reenviar-pedido`, { cotizacion_id: C_CORR1 }, T.compras);
check("reenviar a uno", uno.status === 200 && uno.data?.pedidos?.a_mano?.length === 1, corto(uno.data));
const todos = await pedir("POST", `/notas-pedido/${id}/reenviar-pedido`, {}, T.compras);
check("reenviar a los que no contestaron", todos.status === 200 && todos.data?.pedidos?.a_mano?.length === 5, corto(todos.data));
check("reenviar: el jefe de obra no", (await pedir("POST", `/notas-pedido/${id}/reenviar-pedido`, {}, T.jefe)).status === 403);
const vj = await verSub(T.jefe);
check("el jefe de obra ve el estado de cada pedido, sin teléfonos ni links", vj?.subnotas?.length === 4 && vj.subnotas.every((s) => s.proveedores.every((p) => !p.telefono && !p.a_mano)), corto(vj?.subnotas?.[0]));

console.log("\n── Lo que contesta un proveedor con dos pedidos abiertos (UltraMsg)");
const webhook = (desde, texto) => fetch(API + `/whatsapp/webhook?token=${WEBHOOK}`, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data: { from: `${desde}@c.us`, type: "chat", body: texto } }),
});
const obsDe = async (cot) => (await pedir("GET", `/cotizaciones/${cot}`, null, T.compras)).data?.observaciones || "";
await webhook("5493850000001", "Te hago 10% de descuento pagando contado");
await esperar(1200);
check("sin el código, no se sabe de cuál habla: queda anotado en los dos, para revisarlo",
  /no se supo/.test(await obsDe(C_CORR1)) && /no se supo/.test(await obsDe(C_CORR4)), corto([await obsDe(C_CORR1), await obsDe(C_CORR4)]));
await webhook("5493850000001", `Para el pedido ${NUM}-4 entrego en 48 hs`);
await esperar(1200);
check("con el código, va solo a esa subnota", /48 hs/.test(await obsDe(C_CORR4)) && !/48 hs/.test(await obsDe(C_CORR1)), corto([await obsDe(C_CORR1), await obsDe(C_CORR4)]));
await webhook("5493850000002", "hola");
await esperar(800);
check("un saludo no se manda a leer: queda como observación", /hola/.test((await obsDe(C_FER2)) + (await obsDe(C_FER3))));

console.log("\n── Compras carga a mano precios y condiciones");
const iaAntes = ia.pedidos.length;
const mal = await pedir("PUT", `/cotizaciones/${C_ALFA}`, { items: [{ nota_pedido_item_id: CABLE, precio_unitario: 1 }] }, T.compras);
check("un precio de un renglón que no es de esa subnota, no", mal.status === 400, corto(mal));
check("un descuento de 150%, no", (await pedir("PUT", `/cotizaciones/${C_ALFA}`, { descuento_porcentaje: 150 }, T.compras)).status === 400);
check("control de gestión no carga precios", (await pedir("PUT", `/cotizaciones/${C_ALFA}`, { items: [] }, T.gestion)).status === 403);
const pAlfa = await pedir("PUT", `/cotizaciones/${C_ALFA}`, { items: [{ nota_pedido_item_id: ARENA, precio_unitario: 1000 }], forma_pago: "Transferencia" }, T.compras);
check("Arenera Alfa: $1.000 el m3 sin IVA → total con IVA $7.260", pAlfa.status === 200 && pAlfa.data?.estado === "recibida" && pAlfa.data?.totales?.para_comparar === 7260, corto(pAlfa.data?.totales));
// Más caro por renglón, pero "con el descuento te queda en" $5.785,12 + IVA = $7.000.
const pCorr = await pedir("PUT", `/cotizaciones/${C_CORR1}`, {
  items: [{ nota_pedido_item_id: ARENA, precio_unitario: 1100 }], importes_con_iva: false,
  descuento_porcentaje: 10, total_final: 5785.12, forma_pago: "Contado", plazo_entrega: "48 hs", flete: "incluido", iva_condicion: "discriminado",
}, T.compras);
check("Corralón: el total final escrito sin IVA se guarda con IVA ($7.000)", pCorr.status === 200 && Number(pCorr.data?.total_final) === 7000 && pCorr.data?.totales?.para_comparar === 7000, corto(pCorr.data));
const pCable = await pedir("PUT", `/cotizaciones/${C_FER2}`, { items: [{ nota_pedido_item_id: CABLE, precio_unitario: 500 }] }, T.compras);
check("la ferretería, el cable", pCable.status === 200 && pCable.data?.totales?.suma_renglones === 50000);
const pLatex = await pedir("PUT", `/cotizaciones/${C_FER3}`, { total_final: 15000, importes_con_iva: true, forma_pago: "Transferencia" }, T.compras);
check("solo con un total final (sin precio por renglón) también contestó, y está completa",
  pLatex.status === 200 && pLatex.data?.estado === "recibida" && pLatex.data?.totales?.completa === true && pLatex.data?.totales?.para_comparar === 15000, corto(pLatex.data?.totales));
check("cargar a mano no le pregunta a la IA", ia.pedidos.length === iaAntes);

console.log("\n── Subir un presupuesto que llegó por otro lado (la IA relee con Sonnet)");
// Haiku lo lee mal (foto borrosa: confianza baja) y Sonnet lo lee entero,
// también lo escrito a mano.
const doc = presupuesto({
  haiku: lectura({ confianza: "baja", confianza_motivo: "La foto está borrosa." }),
  sonnet: lectura({
    iva: "incluido", precios: [precio(PIEDRA, "2420", "9680", 4)],
    total_lista_texto: "9680", total_lista_incluye_iva: true, descuento_porcentaje_texto: "7",
    total_final_texto: "9000", total_final_incluye_iva: true, forma_pago: "Cheque a 30 días", plazo_entrega: "48 hs",
    validez: "7 días", flete: "incluido", observaciones: "A mano: con el descuento te queda en $9.000",
    confianza: "alta", confianza_motivo: "Se lee bien, el total cierra.",
  }),
});
const desde = ia.pedidos.length;
const sube = await subir(`/cotizaciones/${C_CORR4}/importar-archivo`, [{ buffer: doc, tipo: "application/pdf", nombre: "presupuesto.pdf" }], {}, T.compras);
check("se sube y se lee", sube.status === 200 && sube.data?.precios === 1, corto(sube));
const usados = ia.pedidos.slice(desde).map((p) => p.cuerpo.model);
check("primero Haiku y, con confianza baja, otra vez con Sonnet", JSON.stringify(usados) === JSON.stringify(["claude-haiku-5-5", "claude-sonnet-5-5"]) && sube.data?.releida === true, corto(usados));
const cuerpos = ia.pedidos.slice(desde).map((p) => p.cuerpo);
check("sin parámetros que esos modelos rechazan (temperature, top_p, top_k, budget_tokens) ni prefill",
  cuerpos.every((c) => !("temperature" in c) && !("top_p" in c) && !("top_k" in c) && !c.thinking?.budget_tokens && c.messages.at(-1).role === "user"), corto(cuerpos.map((c) => Object.keys(c))));
check("con salida estructurada (JSON schema) y esfuerzo", cuerpos.every((c) => c.output_config?.format?.type === "json_schema" && c.output_config?.effort), corto(cuerpos[0]?.output_config));
const leida = (await pedir("GET", `/cotizaciones/${C_CORR4}`, null, T.compras)).data;
check("queda con qué modelo se leyó y la confianza", leida?.lectura_modelo === "claude-sonnet-5-5" && leida?.lectura_confianza === "alta", corto(leida));
check("el precio con IVA incluido se guarda sin IVA ($2.000)", Number(leida?.items?.[0]?.precio_unitario) === 2000 && Number(leida?.items?.[0]?.total_con_iva) === 9680, corto(leida?.items));
check("y lo de afuera de la tabla: total de lista, descuento, total final, pago, entrega, validez, flete, IVA",
  Number(leida?.total_lista) === 9680 && Number(leida?.descuento_porcentaje) === 7 && Number(leida?.total_final) === 9000 && leida?.forma_pago === "Cheque a 30 días" &&
  leida?.plazo_entrega === "48 hs" && leida?.validez === "7 días" && leida?.flete === "incluido" && leida?.iva_condicion === "incluido" && leida?.estado === "recibida", corto(leida));
check("y lo escrito a mano, en las observaciones", /con el descuento te queda/.test(leida?.observaciones || ""));
check("el jefe de obra no sube presupuestos", (await subir(`/cotizaciones/${C_CORR4}/importar-archivo`, [{ buffer: doc, tipo: "application/pdf", nombre: "p.pdf" }], {}, T.jefe)).status === 403);

console.log("\n── Los cuadros comparativos");
const cuadros = await pedir("GET", `/cotizaciones/nota/${id}/cuadros`, null, T.gestion);
check("uno por subnota (control de gestión los puede mirar)", cuadros.status === 200 && cuadros.data?.subnotas?.length === 4, corto(cuadros));
const cuadro1 = cuadros.data?.subnotas?.find((s) => s.id === S1?.id);
const arena = cuadro1?.renglones?.find((r) => r.id === ARENA);
check("en el renglón, el mejor precio unitario es el de Arenera Alfa", arena?.precios?.find((p) => p.es_mejor)?.cotizacion_id === C_ALFA, corto(arena));
check("pero gana el mejor TOTAL FINAL: Corralón, por el descuento", cuadro1?.mejor_cotizacion_id === C_CORR1, corto(cuadro1?.proveedores?.map((p) => [p.nombre, p.para_comparar, p.criterio])));
const pc = cuadro1?.proveedores?.find((p) => p.cotizacion_id === C_CORR1);
check("abajo, por proveedor: total de lista, descuento, total final, pago, entrega, flete, IVA",
  pc?.descuento_porcentaje === 10 && pc?.total_final === 7000 && pc?.forma_pago === "Contado" && pc?.plazo_entrega === "48 hs" && pc?.flete === "incluido" && pc?.iva_condicion === "discriminado", corto(pc));
check("con el modelo y la confianza de la lectura", cuadros.data?.subnotas?.find((s) => s.id === S4?.id)?.proveedores?.[0]?.lectura_modelo === "claude-sonnet-5-5");
const resumen = cuadros.data?.resumen;
check("el resumen: cada subnota con su ganador y el total de la nota",
  resumen?.subnotas?.length === 4 && resumen?.subnotas?.find((s) => s.subnota_id === S1?.id)?.ganador === "Corralón Prueba" &&
  resumen?.total_nota === 7000 + 50000 * 1.21 + 15000 + 9000, corto(resumen));
const lista = await pedir("GET", "/cotizaciones/cuadros", null, T.compras);
check("la nota aparece en el listado de Compras con su resumen", lista.status === 200 && lista.data?.find((n) => n.id === id)?.resumen?.subnotas?.length === 4);
check("el jefe de obra no ve los cuadros", (await pedir("GET", `/cotizaciones/nota/${id}/cuadros`, null, T.jefe)).status === 403);

console.log("\n── Pedir mejora (recotización)");
const sug = await pedir("GET", `/cotizaciones/${C_ALFA}/mejora`, null, T.compras);
check("el texto sugerido trae el mejor total recibido, sin nombrar al otro proveedor",
  sug.status === 200 && sug.data?.mejor_total === 7000 && /7\.000,00/.test(sug.data?.texto_con_mejor) && !/Corral/.test(sug.data?.texto_con_mejor) && sug.data?.texto_con_mejor.includes(`${NUM}-1`), corto(sug.data));
const mej = await pedir("POST", `/cotizaciones/${C_ALFA}/pedir-mejora`, { texto: sug.data?.texto_con_mejor }, T.compras);
check("se pide la mejora (sin WhatsApp, para mandar a mano con el link)", mej.status === 200 && mej.data?.envio?.resultado === "a_mano" && /wa\.me/.test(mej.data?.envio?.link || ""), corto(mej.data));
const enMejora = (await pedir("GET", `/cotizaciones/${C_ALFA}`, null, T.compras)).data;
check("queda recotizando, ronda 2, con lo de la ronda 1 en el historial",
  enMejora?.estado === "recotizando" && enMejora?.ronda === 2 && enMejora?.historial?.length === 1 && enMejora.historial[0].para_comparar === 7260 &&
  enMejora.historial[0].precios?.[0]?.precio_unitario === 1000 && enMejora.historial[0].forma_pago === "Transferencia" && !!enMejora.historial[0].mejora_pedida?.texto, corto(enMejora?.historial));
check("otra vez mientras espera, no", (await pedir("POST", `/cotizaciones/${C_ALFA}/pedir-mejora`, { texto: "¿Y?" }, T.compras)).status === 400);
check("sin texto, no", (await pedir("POST", `/cotizaciones/${C_CORR1}/pedir-mejora`, { texto: " " }, T.compras)).status === 400);
// Contesta: "te lo dejo en $6.900".
const resp = await subir(`/cotizaciones/${C_ALFA}/importar-archivo`, [], { texto: `Te lo dejo en 6900 final ${"IA_SIMULADA:" + JSON.stringify(lectura({ total_final_texto: "6900", total_final_incluye_iva: true }))}` }, T.compras);
check("la respuesta nueva se lee igual", resp.status === 200, corto(resp));
const c1b = (await pedir("GET", `/cotizaciones/nota/${id}/cuadros`, null, T.compras)).data?.subnotas?.find((s) => s.id === S1?.id);
const alfaB = c1b?.proveedores?.find((p) => p.cotizacion_id === C_ALFA);
check("queda recibida y el cuadro muestra la ronda 2: bajó de $7.260 a $6.900",
  alfaB?.estado === "recibida" && alfaB?.cambio?.ronda === 2 && alfaB?.cambio?.antes === 7260 && alfaB?.cambio?.ahora === 6900, corto(alfaB));
check("y ahora gana Arenera Alfa", c1b?.mejor_cotizacion_id === C_ALFA);

console.log("\n── Adjudicar por subnota");
const tarde = await pedir("POST", `/notas-pedido/${id}/subnotas/${S2?.id}/proveedores`, { proveedor_id: beta?.id, enviar: false }, T.compras);
check("con la nota en cotización se puede sumar un proveedor sin mandarle nada", tarde.status === 201 && !tarde.data?.envio, corto(tarde));
check("a uno que no contestó no se le adjudica", (await pedir("PUT", `/cotizaciones/${tarde.data?.cotizacion_id}/adjudicar`, {}, T.compras)).status === 400);
check("control de gestión no adjudica", (await pedir("PUT", `/cotizaciones/${C_ALFA}/adjudicar`, {}, T.gestion)).status === 403);
const a1 = await pedir("PUT", `/cotizaciones/${C_ALFA}/adjudicar`, {}, T.compras);
check("se adjudica la subnota", a1.status === 200 && a1.data?.cerrada === false, corto(a1));
await pedir("PUT", `/cotizaciones/${C_FER2}/adjudicar`, {}, T.compras);
await pedir("PUT", `/cotizaciones/${C_FER3}/adjudicar`, {}, T.compras);
check("con subnotas sin adjudicar, la nota sigue en cotización", (await pedir("GET", `/notas-pedido/${id}`, null, T.jefe)).data?.estado === "en_cotizacion");
const a4 = await pedir("PUT", `/cotizaciones/${C_CORR4}/adjudicar`, {}, T.compras);
check("con la última, la nota queda cerrada", a4.status === 200 && a4.data?.cerrada === true && /cerrada/.test(a4.data?.message), corto(a4));
check("y el jefe de obra la ve cerrada", (await pedir("GET", `/notas-pedido/${id}`, null, T.jefe)).data?.estado === "cerrada");
const cambio = await pedir("PUT", `/cotizaciones/${C_CORR1}/adjudicar`, {}, T.compras);
const cierre = (await pedir("GET", `/cotizaciones/nota/${id}/cuadros`, null, T.compras)).data;
const est = (c) => cierre?.subnotas?.flatMap((s) => s.proveedores).find((p) => p.cotizacion_id === c)?.estado;
check("adjudicar otra vez la misma subnota cambia el proveedor (y la nota sigue cerrada)",
  cambio.status === 200 && est(C_CORR1) === "adjudicada" && est(C_ALFA) === "recibida" && cierre?.nota?.estado === "cerrada", corto([est(C_CORR1), est(C_ALFA), cierre?.nota?.estado]));
check("el resumen: todas adjudicadas, con el total adjudicado",
  cierre?.resumen?.todas_adjudicadas === true && cierre?.resumen?.total_adjudicado === 7000 + 60500 + 15000 + 9000, corto(cierre?.resumen));
check("con la nota cerrada no se pide mejora", (await pedir("POST", `/cotizaciones/${C_ALFA}/pedir-mejora`, { texto: "¿Mejorás?" }, T.compras)).status === 400);
check("la adjudicada no se borra", (await pedir("DELETE", `/cotizaciones/${C_CORR1}`, null, T.compras)).status === 400);

console.log("\n── Los proveedores que se proponen después: primero los que más ganaron");
const otra = await pedir("POST", "/notas-pedido", { fecha: "2026-12-02", obra_id: OBRA, items: [{ rubro_id: ARIDOS, descripcion: "Arena fina", cantidad: 3, unidad: "m3" }] }, T.jefe);
await pedir("PUT", `/notas-pedido/${otra.data?.id}/enviar`, {}, T.jefe);
const vo = (await pedir("GET", `/notas-pedido/${otra.data?.id}/subnotas`, null, T.compras)).data;
check("Corralón (ganó dos subnotas) primero, después los demás con teléfono, por nombre",
  JSON.stringify(vo?.subnotas?.[0]?.proveedores?.map((p) => p.nombre)) === JSON.stringify(["Corralón Prueba", "Arenera Alfa", "Barraca Beta", "Áridos Sin Teléfono"]), corto(vo?.subnotas?.[0]?.proveedores));

console.log("\n── Los proveedores por defecto de cada rubro (José, 15/12/2026)");
// Con su propia obra: las notas de esta parte no cuentan en las de Obra Norte.
const OBRA_RUBROS = (await pedir("POST", "/obras", { nombre: "Obra de los rubros" }, T.admin)).data?.id;
const propuestosDe = async () => {
  const n = await pedir("POST", "/notas-pedido", { fecha: "2026-12-03", obra_id: OBRA_RUBROS, items: [{ rubro_id: ARIDOS, descripcion: "Ripio", cantidad: 2, unidad: "m3" }] }, T.jefe);
  await pedir("PUT", `/notas-pedido/${n.data?.id}/enviar`, {}, T.jefe);
  return ((await pedir("GET", `/notas-pedido/${n.data?.id}/subnotas`, null, T.compras)).data?.subnotas?.[0]?.proveedores || []).map((p) => p.nombre);
};
let rp = await pedir("GET", `/rubros/${ARIDOS}/proveedores`, null, T.compras);
check("compras ve los proveedores del rubro y a quiénes se les pediría hoy",
  rp.status === 200 && rp.data?.cantidad_por_subnota === 5 && rp.data?.proveedores?.length === 4 && rp.data?.propuestos?.[0]?.nombre === "Corralón Prueba", corto(rp.data));
check("el jefe de obra no", (await pedir("GET", `/rubros/${ARIDOS}/proveedores`, null, T.jefe)).status === 403);
check("control de gestión no los elige", (await pedir("PUT", `/rubros/${ARIDOS}/por-defecto`, { proveedores: [beta?.id] }, T.gestion)).status === 403);
check("el mismo dos veces, no", (await pedir("PUT", `/rubros/${ARIDOS}/por-defecto`, { proveedores: [beta?.id, beta?.id] }, T.compras)).status === 400);
let pd = await pedir("PUT", `/rubros/${ARIDOS}/por-defecto`, { proveedores: [beta?.id, sinTel?.id] }, T.compras);
check("compras elige dos por defecto, en su orden", pd.status === 200 && JSON.stringify(pd.data?.proveedores?.filter((p) => p.por_defecto).map((p) => p.nombre)) === JSON.stringify(["Barraca Beta", "Áridos Sin Teléfono"]), corto(pd.data));
check("el listado de rubros cuenta los por defecto", ((await pedir("GET", "/rubros", null, T.compras)).data || []).find((r) => r.id === ARIDOS)?.proveedores_por_defecto === 2);
check("van primero los elegidos, en su orden, y se completa con los demás del rubro",
  JSON.stringify(await propuestosDe()) === JSON.stringify(["Barraca Beta", "Áridos Sin Teléfono", "Corralón Prueba", "Arenera Alfa"]));
const mas = [];
for (const n of ["Cantera Uno", "Cantera Dos", "Cantera Tres"]) mas.push((await pedir("POST", "/proveedores", { nombre: n, telefono: `38540000${mas.length + 10}`, rubros: [ARIDOS] }, T.compras)).data);
check("con más proveedores en el rubro, se completa solo hasta 5", (await propuestosDe()).length === 5);
await pedir("PUT", `/proveedores/${beta?.id}`, { nombre: "Barraca Beta", rubros: [ARIDOS, PINTURAS] }, T.compras);
rp = await pedir("GET", `/rubros/${ARIDOS}/proveedores`, null, T.compras);
check("editar un proveedor no le saca la marca de por defecto", rp.data?.proveedores?.find((p) => p.id === beta?.id)?.por_defecto === true, corto(rp.data?.proveedores));
const seis = [mas[2]?.id, mas[1]?.id, mas[0]?.id, beta?.id, alfa?.id, ferreteria?.id];
pd = await pedir("PUT", `/rubros/${ARIDOS}/por-defecto`, { proveedores: seis }, T.compras);
check("se pueden elegir más de 5 (uno de otro rubro queda sumado al rubro)", pd.status === 200 && pd.data?.proveedores?.some((p) => p.id === ferreteria?.id && p.por_defecto), corto(pd.data));
check("y se les pide a todos los elegidos, en su orden",
  JSON.stringify(await propuestosDe()) === JSON.stringify(["Cantera Tres", "Cantera Dos", "Cantera Uno", "Barraca Beta", "Arenera Alfa", "Ferretería sin CUIT"]));
await pedir("DELETE", `/proveedores/${mas[0]?.id}`, null, T.admin);
check("uno dado de baja no se elige", (await pedir("PUT", `/rubros/${ARIDOS}/por-defecto`, { proveedores: [mas[0]?.id] }, T.compras)).status === 400);
check("ni se le pide cotización aunque haya quedado marcado", !(await propuestosDe()).includes("Cantera Uno"));
pd = await pedir("PUT", `/rubros/${ARIDOS}/por-defecto`, { proveedores: [] }, T.compras);
check("sin ninguno elegido, vuelve a proponer 5 por teléfono y lo ganado", pd.status === 200 && pd.data?.propuestos?.length === 5 && !pd.data?.proveedores?.some((p) => p.por_defecto), corto(pd.data));

console.log("\n── El número de la nota");
const sur = await pedir("POST", "/obras", { nombre: "Obra Sur" }, T.jefe);
const nA = await pedir("POST", "/notas-pedido", { numero: NUM, fecha: "2026-11-30", obra_id: sur.data?.id, items }, T.jefe);
const nB = await pedir("POST", "/notas-pedido", { numero: NUM, fecha: "2026-11-30", obra_id: sur.data?.id, items }, T.jefe);
const numeros = new Set([NUM, nA.data?.numero, nB.data?.numero]);
check("dos notas pedidas con el mismo número salen con números distintos", nA.status === 201 && nB.status === 201 && numeros.size === 3, corto([...numeros]));
check("el jefe de obra no cambia el número", (await pedir("PUT", `/notas-pedido/${nA.data?.id}`, { numero: "NP-2026-9999" }, T.jefe)).status === 403);
check("el administrador no le pone el de otra", (await pedir("PUT", `/notas-pedido/${nA.data?.id}`, { numero: NUM }, T.admin)).status === 409);
check("editarla mandando el mismo número, sí", (await pedir("PUT", `/notas-pedido/${nA.data?.id}`, { numero: nA.data?.numero, fecha: "2026-11-30" }, T.jefe)).status === 200);
check("no se pasa a una obra cerrada", (await pedir("PUT", `/notas-pedido/${nA.data?.id}`, { obra_id: CERRADA }, T.jefe)).status === 400);
await pedir("PUT", `/notas-pedido/${nB.data?.id}/enviar`, {}, T.jefe);
const nuevoNum = nB.data?.numero.replace(/\d{4}$/, "0777");
check("el administrador corrige el número de una enviada y las subnotas toman el código nuevo",
  (await pedir("PUT", `/notas-pedido/${nB.data?.id}`, { numero: nuevoNum }, T.admin)).status === 200 &&
  (await pedir("GET", `/notas-pedido/${nB.data?.id}/subnotas`, null, T.compras)).data?.subnotas?.[0]?.codigo === `${nuevoNum}-1`);

console.log("\n── Una obra con notas");
const conNotas = await pedir("DELETE", `/obras/${OBRA}`, null, T.admin);
check("no se borra: se cierra", conNotas.status === 400 && /Cerrala/.test(conNotas.data?.message), corto(conNotas));
check("y cuenta sus notas", (await pedir("GET", "/obras?todas=1", null, T.admin)).data?.find((o) => o.id === OBRA)?.notas === 2);

console.log("\n── Los webhooks de WhatsApp");
const sinToken = await fetch(API + "/whatsapp/webhook", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data: { from: "5493850000001@c.us", type: "chat", body: "hola" } }) });
check("sin el token de UltraMsg no entra", sinToken.status === 401);
const conToken = await fetch(API + `/whatsapp/webhook?token=${WEBHOOK}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data: { from: "5493859999999@c.us", type: "chat", body: "hola" } }) });
check("con el token, contesta (y lo de un desconocido se ignora)", conToken.status === 200);
const verif = await fetch(API + "/whatsapp/meta?hub.mode=subscribe&hub.verify_token=cualquiera&hub.challenge=123");
check("sin Meta configurado, la verificación del webhook de Meta no pasa", verif.status === 403);

ia.cerrar();
console.log(`\n${ok} pasaron, ${fail} fallaron`);
process.exit(fail ? 1 : 0);
