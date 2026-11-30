// El Sistema de Costos de la misma empresa: con él se comparten los proveedores
// con CUIT, y nada más.
//
// Compras y Costos son dos sistemas aparte, con bases aparte (pedido de José,
// 29/11/2026): las contadoras y los socios no entran acá y los de compras no
// entran allá. Cada uno tiene sus propias obras (las de Compras se crean en
// Compras: routes/obras.js). Pero les compran a los mismos proveedores, así que
// se pasan ese listado, servidor a servidor, con una clave que tienen los dos:
//
//   COSTOS_API             la API de Costos (https://costos-mdf-backend.onrender.com/api)
//   CLAVE_ENTRE_SISTEMAS   un secreto, EL MISMO en Costos y en Compras
//
// Sin ellas Compras trabaja solo, con los proveedores que ya tiene.
//
// La regla es la misma que entre MDF y Falube (utils/empresaHermana.js de
// Costos): el mismo CUIT es el mismo proveedor; sin CUIT no se comparte; nunca
// se borra nada y el "activo" es de cada sistema. Cada uno trae lo del otro:
// Compras pide los de Costos y Costos pide los de Compras
// (GET /api/proveedores/compartidos).

import crypto from "crypto";
import Proveedor from "../models/Proveedor.js";
import { esCuit, normalizarCuit } from "./validacion.js";

const CADA = 5 * 60 * 1000; // no más de una vez cada cinco minutos (salvo que se pida)
const ESPERA = 6000;        // si Costos no contesta en 6 segundos, se sigue sin él

export function costosConfigurado() {
  return !!(process.env.COSTOS_API && process.env.CLAVE_ENTRE_SISTEMAS);
}

/** ¿El pedido viene del Sistema de Costos? Comparación en tiempo constante. */
export function esCostos(req) {
  const clave = process.env.CLAVE_ENTRE_SISTEMAS || "";
  const dada = String(req.get("x-clave-sistemas") || "");
  if (!clave || dada.length !== clave.length) return false;
  return crypto.timingSafeEqual(Buffer.from(dada), Buffer.from(clave));
}

async function pedirACostos(ruta) {
  const url = `${String(process.env.COSTOS_API).replace(/\/+$/, "")}${ruta}`;
  const r = await fetch(url, {
    headers: { "x-clave-sistemas": process.env.CLAVE_ENTRE_SISTEMAS },
    signal: AbortSignal.timeout(ESPERA),
  });
  if (!r.ok) {
    // Los dos errores que aparecen al configurar Render, dichos de forma que se
    // sepa qué tocar.
    if (r.status === 401) throw new Error("la clave no coincide: CLAVE_ENTRE_SISTEMAS tiene que ser la misma en Costos y en Compras");
    if (r.status === 404) throw new Error("Costos no tiene configurada la conexión con Compras (falta CLAVE_ENTRE_SISTEMAS allá)");
    throw new Error(`Costos contestó con un error (${r.status})`);
  }
  const d = await r.json();
  return Array.isArray(d) ? d : [];
}

// Que no responda es lo normal si se está reiniciando: Render duerme los
// servicios. No es un error de nadie, y se reintenta sola más tarde.
function motivoDe(e) {
  if (e.name === "TimeoutError" || e.name === "AbortError") return "tardó demasiado en contestar";
  if (/fetch failed|ECONNREFUSED|ENOTFOUND/i.test(e.message)) return "no responde (puede estar reiniciándose; se vuelve a intentar sola en unos minutos)";
  return e.message;
}

// Una sola sincronización a la vez de cada cosa, y no más seguido que CADA.
function conFreno(nombre, trabajo) {
  let ultima = 0, enCurso = null;
  return async ({ forzar = false } = {}) => {
    if (!costosConfigurado()) return { error: "La conexión con el Sistema de Costos no está configurada (COSTOS_API y CLAVE_ENTRE_SISTEMAS)." };
    if (enCurso) return enCurso;
    if (!forzar && Date.now() - ultima < CADA) return { omitida: true };
    enCurso = (async () => {
      try {
        const r = await trabajo();
        ultima = Date.now();
        return r;
      } catch (e) {
        console.error(`Sincronizando ${nombre} con Costos:`, e.message);
        return { error: `No se pudo traer ${nombre} del Sistema de Costos: ${motivoDe(e)}.` };
      } finally {
        enCurso = null;
      }
    })();
    return enCurso;
  };
}

// ── Proveedores ────────────────────────────────────────────────────────────

/** Lo que se le comparte a Costos: solo los que tienen CUIT. */
export async function proveedoresParaCompartir() {
  const todos = await Proveedor.findAll({ order: [["nombre", "ASC"]] });
  return todos
    .filter((p) => esCuit(p.cuit))
    .map((p) => ({
      nombre: p.nombre, cuit: normalizarCuit(p.cuit), telefono: p.telefono || null,
      email: p.email || null, activo: !!p.activo, updatedAt: p.updatedAt,
    }));
}

/**
 * Qué hay que hacer con los proveedores que mandó Costos. Es la misma regla
 * que entre MDF y Falube:
 *   - un CUIT que acá no está → se crea (si allá está activo);
 *   - un CUIT que está en los dos → se actualiza nombre, teléfono y mail solo si
 *     el de allá es más nuevo Y algo cambió. Lo segundo es lo que evita el
 *     ping-pong: después de copiar, los dos quedan iguales y no hay nada más
 *     que mandar.
 * El teléfono es importante acá: por él se reconoce al proveedor que contesta
 * una cotización por WhatsApp.
 */
export function planDeSincronizacion(locales, remotos) {
  const porCuit = new Map();
  for (const l of locales) {
    const c = normalizarCuit(l.cuit);
    if (c) porCuit.set(c, l);
  }
  const crear = [];
  const actualizar = [];
  for (const r of remotos || []) {
    const cuit = normalizarCuit(r.cuit);
    if (!esCuit(cuit) || !String(r.nombre || "").trim()) continue;
    const l = porCuit.get(cuit);
    if (!l) {
      if (r.activo !== false) {
        crear.push({ nombre: String(r.nombre).trim(), cuit, telefono: r.telefono || null, email: r.email || null });
      }
      continue;
    }
    const cambios = {};
    for (const campo of ["nombre", "telefono", "email"]) {
      const valor = campo === "nombre" ? String(r.nombre).trim() : r[campo] || null;
      if ((l[campo] || null) !== valor) cambios[campo] = valor;
    }
    const masNuevo = new Date(r.updatedAt).getTime() > new Date(l.updatedAt).getTime();
    if (Object.keys(cambios).length && masNuevo) actualizar.push({ id: l.id, cambios });
  }
  return { crear, actualizar };
}

export const sincronizarProveedores = conFreno("los proveedores", async () => {
  const remotos = await pedirACostos("/proveedores/compartidos");
  const locales = await Proveedor.findAll();
  const { crear, actualizar } = planDeSincronizacion(locales, remotos);
  for (const p of crear) await Proveedor.create({ ...p, activo: true });
  for (const a of actualizar) await Proveedor.update(a.cambios, { where: { id: a.id } });
  return { nuevos: crear.length, actualizados: actualizar.length };
});

/** Al arrancar y cada diez minutos: los proveedores al día sin que nadie lo pida. */
export function sincronizarCadaTanto() {
  if (!costosConfigurado()) {
    console.warn("⚠️  Sin COSTOS_API / CLAVE_ENTRE_SISTEMAS: Compras trabaja con los proveedores que ya tiene.");
    return null;
  }
  const una = async () => {
    const p = await sincronizarProveedores({ forzar: true });
    if (p.error) console.warn("⚠️ ", p.error);
  };
  una();
  const t = setInterval(una, 10 * 60 * 1000);
  t.unref?.();
  return t;
}
