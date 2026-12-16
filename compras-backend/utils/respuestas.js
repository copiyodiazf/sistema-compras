// A qué cotización va lo que contesta un proveedor (circuito nuevo, 02/12/2026).
//
// El proveedor se reconoce por el teléfono (los últimos 10 dígitos). Después:
//   1. Sus cotizaciones abiertas: las que esperan respuesta (pendiente o
//      recotizando) de notas en cotización. Si no tiene ninguna, las que ya
//      contestó: un segundo archivo o una corrección completan esa misma.
//   2. Si es una sola, va ahí.
//   3. Si son varias (varias subnotas, incluso de distintas notas), se busca el
//      código de la subnota en el texto y, si no está, en el documento (la IA
//      dice si lo vio).
//   4. Si no aparece ningún código, se lee contra los renglones de todas y cada
//      precio va a la cotización de la subnota de su renglón. Las condiciones
//      comunes (forma de pago, entrega, flete...) van a todas las que tocó; los
//      totales no, porque no se sabe de qué parte son.
import { Op } from "sequelize";
import Cotizacion from "../models/Cotizacion.js";
import CotizacionItem from "../models/CotizacionItem.js";
import NotaPedido from "../models/NotaPedido.js";
import NotaPedidoItem from "../models/NotaPedidoItem.js";
import Subnota from "../models/Subnota.js";
import Proveedor from "../models/Proveedor.js";
import ProveedorContacto from "../models/ProveedorContacto.js";
import { sequelize } from "../database.js";
import { leerPresupuesto } from "./leerPresupuesto.js";
import { aplicarLectura, juntarObservaciones } from "./cotizaciones.js";
import { diezDigitos } from "./whatsappMeta.js";
import { avisarACompras } from "./avisos.js";
import { claveTelefono } from "./contactosProveedor.js";

/**
 * El proveedor activo con ese teléfono, comparando los últimos 10 dígitos. Vale
 * cualquiera de sus teléfonos, no solo el principal (15/12/2026): en Lo Bruno el
 * pedido le llega a Gimena, pero puede contestar Analía desde su celular.
 */
export async function proveedorPorTelefono(telefono) {
  if (diezDigitos(telefono).length < 8) return null;
  // Se compara el número de WhatsApp entero: "0385 15 688-6705" es el mismo
  // que escribe desde 5493856886705 (los últimos 10 dígitos a secas no lo ven).
  const clave = claveTelefono(telefono);
  const contactos = await ProveedorContacto.findAll({ include: [{ model: Proveedor, as: "proveedor", where: { activo: true } }] });
  const contacto = contactos.find((c) => claveTelefono(c.telefono) === clave);
  if (contacto) return contacto.proveedor;
  // Los cargados antes de los contactos tienen el teléfono solo en el proveedor.
  const candidatos = await Proveedor.findAll({ where: { activo: true, telefono: { [Op.ne]: null } } });
  return candidatos.find((p) => claveTelefono(p.telefono) === clave) || null;
}

const conTodo = [
  { model: Subnota, as: "subnota", include: [{ model: NotaPedidoItem, as: "items" }] },
  { model: NotaPedido, as: "notaPedido", where: { estado: "en_cotizacion" } },
  { model: CotizacionItem, as: "items" },
];

/** Las cotizaciones del proveedor que pueden recibir esta respuesta (paso 1). */
export async function cotizacionesAbiertas(proveedorId) {
  const buscar = (estados) => Cotizacion.findAll({
    where: { proveedor_id: proveedorId, estado: { [Op.in]: estados }, subnota_id: { [Op.ne]: null } },
    include: conTodo,
    order: [["updatedAt", "DESC"], ["id", "DESC"]],
  });
  const abiertas = await buscar(["pendiente", "recotizando"]);
  return abiertas.length ? abiertas : buscar(["recibida"]);
}

const escapar = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * La cotización cuyo código aparece en el texto (completo, "NP-2026-0012-2", o
 * abreviado, "0012-2"). Si aparecen códigos de más de una, o ninguno, null.
 */
export function cotizacionPorCodigo(texto, cots) {
  const t = String(texto || "");
  if (!t.trim()) return null;
  const encontradas = cots.filter((c) => {
    const codigo = c.subnota?.codigo || "";
    if (!codigo) return false;
    if (new RegExp(`(^|[^\\w-])${escapar(codigo)}(?![\\w])`, "i").test(t)) return true;
    // Abreviado: el último bloque del número de la nota y el de la subnota.
    const m = codigo.match(/(\d+)-(\d+)$/);
    return m ? new RegExp(`(^|[^\\d-])0*${Number(m[1])}\\s*-\\s*${m[2]}(?!\\d)`).test(t) : false;
  });
  const unicas = [...new Map(encontradas.map((c) => [c.id, c])).values()];
  return unicas.length === 1 ? unicas[0] : null;
}

// Un mensaje de texto sin archivo que no parece información comercial ("hola",
// "ya te paso") no se le manda a la IA: queda como observación.
const PALABRAS = /(descuento|cheque|contado|efectivo|transferenc|d[ií]as|plazo|pago|entrega|adelanto|anticipo|cuota|financ|bonific|%|\$|iva|final|precio|total|flete|queda|dejo)/i;
export const pareceComercial = (t) => String(t || "").trim().length > 8 && (/\d/.test(t) || PALABRAS.test(t));

const renglonesDe = (c) => (c.subnota?.items || []).map((i) => ({
  id: i.id, descripcion: i.descripcion, cantidad: Number(i.cantidad), unidad: i.unidad, codigo: c.subnota.codigo,
}));

/**
 * Procesa lo que mandó un proveedor (por WhatsApp).
 * @param proveedor  el que escribió
 * @param archivos   [{ buffer, mimetype }]
 * @param texto      lo que escribió (mensaje o leyendas)
 * @returns {Promise<{ resultado: string, cotizaciones?: number[], modelo?: string }>}
 */
export async function procesarRespuesta({ proveedor, archivos = [], texto = "" }) {
  const candidatas = await cotizacionesAbiertas(proveedor.id);
  if (!candidatas.length) return { resultado: "sin cotizaciones abiertas" };

  let elegidas = candidatas;
  const porTexto = candidatas.length > 1 ? cotizacionPorCodigo(texto, candidatas) : null;
  if (porTexto) elegidas = [porTexto];

  // Texto suelto sin pinta de precio: observación, sin gastar una lectura.
  if (!archivos.length && !pareceComercial(texto)) {
    const destino = elegidas.length === 1 ? elegidas[0] : candidatas[0];
    if (String(texto || "").trim()) await destino.update({ observaciones: juntarObservaciones(destino.observaciones, `• ${String(texto).trim()}`) });
    return { resultado: "observación", cotizaciones: [destino.id] };
  }

  const renglones = elegidas.flatMap(renglonesDe);
  const lectura = await leerPresupuesto({ archivos, texto, renglones, codigos: elegidas.length > 1 ? elegidas.map((c) => c.subnota.codigo) : [] });
  if (!lectura.ok) {
    const aviso = `[WhatsApp] Llegó ${archivos.length ? "un presupuesto" : "un mensaje"} que no se pudo leer solo (${lectura.razon}). Revisalo y cargalo a mano.`;
    for (const c of elegidas) {
      await c.update({ observaciones: juntarObservaciones(juntarObservaciones(c.observaciones, texto ? `• ${String(texto).trim()}` : ""), aviso) });
    }
    await avisarACompras(`⚠️ *${proveedor.nombre}* mandó ${archivos.length ? "un presupuesto" : "un mensaje"} que no se pudo leer solo (${elegidas.map((c) => c.subnota.codigo).join(", ")}). Revisalo en el sistema.`);
    return { resultado: "no se pudo leer", cotizaciones: elegidas.map((c) => c.id) };
  }

  const l = lectura.lectura;
  // El código que vio la IA en el documento.
  if (elegidas.length > 1 && l.codigo_pedido) {
    const porDocumento = cotizacionPorCodigo(l.codigo_pedido, elegidas);
    if (porDocumento) elegidas = [porDocumento];
  }

  const tocadas = [];
  await sequelize.transaction(async (t) => {
    if (elegidas.length === 1) {
      const c = elegidas[0];
      await aplicarLectura(c, l, { renglones: renglonesDe(c), modelo: lectura.modelo, texto, transaction: t });
      tocadas.push(c);
      return;
    }
    // Varias y sin código: cada precio a la cotización de la subnota de su renglón.
    const deRenglon = new Map();
    for (const c of elegidas) for (const r of c.subnota.items) deRenglon.set(r.id, c);
    const conPrecios = new Set(l.precios.map((p) => deRenglon.get(Number(p.nota_pedido_item_id))).filter(Boolean));
    const codigos = elegidas.map((c) => c.subnota.codigo).join(", ");
    if (!conPrecios.size) {
      // Ni precios ni código: no se sabe de qué pedido habla. Queda anotado en todas.
      for (const c of elegidas) {
        await c.update({ observaciones: juntarObservaciones(c.observaciones, `• ${String(texto || "(archivo sin precios)").trim()} [no se supo a cuál de sus pedidos abiertos (${codigos}) se refiere: revisalo]`) }, { transaction: t });
      }
      return;
    }
    const nota_extra = conPrecios.size > 1
      ? `[IA] El presupuesto cubría varios pedidos (${[...conPrecios].map((c) => c.subnota.codigo).join(", ")}) sin decir el código: se repartió por renglón; el total final no se pudo repartir.`
      : null;
    for (const c of conPrecios) {
      await aplicarLectura(c, l, { renglones: renglonesDe(c), modelo: lectura.modelo, texto, compartida: conPrecios.size > 1, nota_extra, transaction: t });
      tocadas.push(c);
    }
  });

  if (tocadas.length) {
    const lista = tocadas.map((c) => c.subnota.codigo).join(", ");
    await avisarACompras(
      `💰 *${proveedor.nombre}* contestó el pedido ${lista}. Se leyó con ${lectura.modelo}` +
      ` (confianza ${l.confianza}). Revisalo en el cuadro comparativo.`
    );
  }
  return { resultado: "leída", cotizaciones: tocadas.map((c) => c.id), modelo: lectura.modelo };
}
