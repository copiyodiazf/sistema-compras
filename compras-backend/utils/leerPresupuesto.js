// La lectura con IA de lo que contesta un proveedor (circuito nuevo, 02/12/2026).
//
// Lee TODO el documento, no solo la tabla: los precios de cada renglón y
// también lo que está escrito afuera o a mano (el total de lista, el
// descuento, "con el descuento te queda en $X", el total final, la forma de
// pago, el plazo de entrega, la validez, el flete, si los precios incluyen IVA,
// otras notas) y dice cuánto se puede confiar en lo que leyó.
//
// ── Dos modelos ──────────────────────────────────────────────────────────
// Primero claude-haiku-5-5 (rápido y barato: la mayoría de los presupuestos
// son una tabla prolija). Si vuelve con confianza baja, con un JSON que no se
// puede leer, con renglones que no pudo aparear con los de la nota, o falla, se
// relee con claude-sonnet-5-5. La cotización guarda con qué modelo se leyó.
//
// Lo que estos modelos piden (shared/model-migration.md de la guía de la API):
//   - nada de temperature / top_p / top_k ni budget_tokens: los dos los
//     rechazan con un 400. El razonamiento es adaptativo y se regula con
//     output_config.effort (acá "medium": leer bien un papel escrito a mano
//     vale más que unos segundos).
//   - sin "prefill": el formato lo asegura la salida estructurada
//     (output_config.format con un JSON schema), que los dos aceptan.
//   - la respuesta puede empezar con bloques de razonamiento: se lee por tipo
//     de bloque, no el primero.
//   - pueden negarse (stop_reason "refusal"): se mira antes de leer.
//   - max_tokens alcanza para pensar y contestar.
import { clienteClaude, buildContentParts, textoDeRespuesta, esExcel } from "./extraerConClaude.js";
import { parsearNumeroArgentino, preciosDeLectura, parsearExcel } from "./parsearPresupuesto.js";

export const modeloRapido = () => process.env.IA_MODELO_RAPIDO || "claude-haiku-5-5";
export const modeloFino = () => process.env.IA_MODELO_FINO || "claude-sonnet-5-5";

const nulo = (s) => ({ anyOf: [s, { type: "null" }] });
const TEXTO = { type: "string" };
const CONFIANZA = { type: "string", enum: ["alta", "media", "baja"] };
const objeto = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });

export const ESQUEMA = objeto({
  codigo_pedido: nulo(TEXTO),
  moneda: { type: "string", enum: ["ARS", "USD", "desconocido"] },
  iva: { type: "string", enum: ["incluido", "discriminado", "no_dice"] },
  precios: {
    type: "array",
    items: objeto({
      renglon_id: { type: "integer" },
      descripcion_en_documento: TEXTO,
      cantidad_texto: nulo(TEXTO),
      precio_unitario_texto: nulo(TEXTO),
      total_renglon_texto: nulo(TEXTO),
      confianza: CONFIANZA,
    }),
  },
  renglones_sin_aparear: {
    type: "array",
    items: objeto({ descripcion: TEXTO, precio_texto: nulo(TEXTO) }),
  },
  total_lista_texto: nulo(TEXTO),
  total_lista_incluye_iva: nulo({ type: "boolean" }),
  descuento_porcentaje_texto: nulo(TEXTO),
  descuento_monto_texto: nulo(TEXTO),
  total_final_texto: nulo(TEXTO),
  total_final_incluye_iva: nulo({ type: "boolean" }),
  forma_pago: nulo(TEXTO),
  plazo_entrega: nulo(TEXTO),
  validez: nulo(TEXTO),
  flete: { type: "string", enum: ["incluido", "aparte", "no_incluye", "no_dice"] },
  flete_monto_texto: nulo(TEXTO),
  observaciones: nulo(TEXTO),
  confianza: CONFIANZA,
  confianza_motivo: TEXTO,
});

function instrucciones(renglones, codigos) {
  const lista = renglones.map((r) => `  - renglon_id ${r.id}${r.codigo ? ` (pedido ${r.codigo})` : ""}: ${r.descripcion} — ${Number(r.cantidad)} ${r.unidad}`).join("\n");
  return `Sos el asistente de Compras de una constructora argentina. Un proveedor contestó un pedido de cotización de materiales (puede ser un presupuesto en PDF, una foto, una planilla o un mensaje de WhatsApp, a veces con cosas escritas a mano).

Los renglones que le pedimos son:
${lista}
${codigos.length ? `\nLos códigos de los pedidos abiertos de este proveedor son: ${codigos.join(", ")}. Si el documento o el mensaje menciona alguno (completo o abreviado, por ejemplo "0012-2"), ponelo en codigo_pedido tal como figura en nuestra lista; si no aparece ninguno, null.\n` : ""}
Leé TODO: la tabla y también lo que está fuera de ella o escrito a mano.

Precios (en "precios"), uno por cada renglón nuestro que el proveedor cotizó:
- renglon_id: el de nuestra lista que corresponde a esa línea del documento.
- Los números como texto, sin separador de miles y con punto decimal ("1.009.319,49" → "1009319.49"), tal como figuran (con o sin IVA, como estén).
- precio_unitario_texto: la columna de precio unitario de ESA fila, nunca la del total.
- total_renglon_texto: el total o importe de esa fila.
- cantidad_texto: el número de la columna de cantidad (no los números del nombre del producto, como medidas). Si no hay, null.
- Si un renglón nuestro no aparece con precio, no lo inventes: no lo pongas.
- Las líneas del documento que no corresponden a ningún renglón nuestro van en renglones_sin_aparear (no pongas ahí subtotales, totales ni el IVA).

Condiciones (pueden estar al pie, en el mensaje o escritas a mano):
- iva: "discriminado" si el IVA aparece aparte (subtotal + IVA); "incluido" si dice que los precios lo incluyen o son precios finales; "no_dice" si no se sabe.
- total_lista_texto: el total antes del descuento. total_lista_incluye_iva: si ese número incluye IVA (null si no se sabe).
- descuento_porcentaje_texto (por ejemplo "10") y descuento_monto_texto: el descuento, si hay.
- total_final_texto: lo que se termina pagando, con el descuento aplicado. Frases como "con el descuento te queda en $X" o "te lo dejo en $X" son el total final. total_final_incluye_iva: si ese número incluye IVA (null si no se sabe).
- forma_pago (contado, transferencia, cheque a 30/60 días...), plazo_entrega, validez de la oferta: textos cortos, como los escribió el proveedor.
- flete: "incluido", "aparte" (lo cobra aparte; el monto en flete_monto_texto), "no_incluye" (no entrega o hay que retirarlo) o "no_dice".
- observaciones: cualquier otra cosa que diga el proveedor y le sirva a Compras (marcas, faltantes, reemplazos), en una o dos frases. null si no hay.

confianza: "alta" si todo se lee claro y los totales cierran; "media" si algo se interpretó; "baja" si el documento se lee mal, está cortado o hubo que adivinar. confianza_motivo: en una frase, por qué.

Si el mensaje no trae precios ni condiciones, devolvé las listas vacías y los campos en null, con confianza "alta" y el motivo.`;
}

async function llamar(modelo, contenido) {
  try {
    const r = await clienteClaude().messages.create({
      model: modelo,
      max_tokens: 16000,
      output_config: { effort: "medium", format: { type: "json_schema", schema: ESQUEMA } },
      messages: [{ role: "user", content: contenido }],
    });
    if (r.stop_reason === "refusal") return { ok: false, razon: "La IA no quiso leer el documento." };
    const texto = textoDeRespuesta(r);
    try {
      return { ok: true, datos: JSON.parse(texto) };
    } catch {
      return { ok: false, jsonInvalido: true, razon: r.stop_reason === "max_tokens" ? "La respuesta de la IA quedó cortada." : "La IA no devolvió un JSON válido." };
    }
  } catch (err) {
    console.error(`⛔ Lectura con ${modelo}:`, err.status || "", err.message);
    return { ok: false, razon: `No se pudo consultar a la IA (${err.status || err.code || "sin respuesta"}).` };
  }
}

/** Por qué una lectura merece una segunda con el modelo más fino, o null. */
export function motivoParaReleer(r) {
  if (!r.ok) return r.jsonInvalido ? "el JSON vino inválido" : `falló (${r.razon})`;
  if (r.datos?.confianza === "baja") return "vino con confianza baja";
  if ((r.datos?.renglones_sin_aparear || []).length) return "hubo renglones que no pudo aparear";
  return null;
}

// "$ 1.234,50" → 1234.5; vacío o cero → null.
const numero = (t) => {
  if (t === null || t === undefined || String(t).trim() === "") return null;
  const n = parsearNumeroArgentino(t);
  return Number.isFinite(n) && n !== 0 ? n : null;
};
const redondear = (n) => (n === null ? null : Math.round(n * 100) / 100);

/**
 * Lo que leyó la IA, pasado a lo que se guarda en la cotización: precios por
 * renglón sin IVA, e importes (total de lista, descuento, total final) CON IVA
 * para comparar a todos con el mismo criterio. Un importe que el proveedor
 * escribió sin IVA se lleva a con IVA; si no dice, se toma como lo que se
 * paga (con IVA), igual que los precios que no lo discriminan.
 */
export function normalizarLectura(datos, renglones, pct = 21) {
  const factor = 1 + pct / 100;
  const tiene_iva = datos.iva === "discriminado";
  const conIva = (t, incluye) => { const n = numero(t); return n === null ? null : redondear(incluye === false ? n * factor : n); };
  const precios = preciosDeLectura(
    (datos.precios || []).map((p) => ({
      nota_pedido_item_id: p.renglon_id, precio_unitario_texto: p.precio_unitario_texto, cantidad_texto: p.cantidad_texto,
      total_fila_texto: p.total_renglon_texto, confianza: p.confianza, observaciones: p.descripcion_en_documento,
    })),
    tiene_iva, renglones, pct
  );
  return {
    codigo_pedido: datos.codigo_pedido || null,
    tiene_iva,
    iva_condicion: datos.iva || "no_dice",
    precios,
    renglones_sin_aparear: datos.renglones_sin_aparear || [],
    total_lista: conIva(datos.total_lista_texto, datos.total_lista_incluye_iva),
    descuento_porcentaje: numero(datos.descuento_porcentaje_texto),
    descuento_monto: conIva(datos.descuento_monto_texto, datos.total_final_incluye_iva),
    total_final: conIva(datos.total_final_texto, datos.total_final_incluye_iva),
    forma_pago: datos.forma_pago || null,
    plazo_entrega: datos.plazo_entrega || null,
    validez: datos.validez || null,
    flete: datos.flete || "no_dice",
    flete_monto: numero(datos.flete_monto_texto),
    observaciones: datos.observaciones || null,
    confianza: datos.confianza || "media",
    confianza_motivo: datos.confianza_motivo || null,
    moneda: datos.moneda || "desconocido",
  };
}

/**
 * Lee lo que mandó un proveedor.
 * @param archivos   [{ buffer, mimetype }] (fotos, PDF, planillas), puede estar vacío
 * @param texto      lo que escribió en el mensaje (o la leyenda del archivo)
 * @param renglones  los renglones contra los que se lee [{ id, descripcion, cantidad, unidad, codigo? }]
 * @param codigos    los códigos de los pedidos abiertos del proveedor
 * @returns {Promise<{ ok, lectura?, modelo?, modelos, releida, motivo_relectura?, razon? }>}
 */
export async function leerPresupuesto({ archivos = [], texto = "", renglones = [], codigos = [] }) {
  if (!process.env.ANTHROPIC_API_KEY) {
    // Sin IA, una planilla Excel se puede leer igual (solo los precios).
    const excel = archivos.find((a) => esExcel(a.mimetype));
    if (excel) {
      const r = parsearExcel(excel.buffer, renglones);
      if (!r.error && r.items_mapeados.length) {
        return {
          ok: true, modelo: "planilla (sin IA)", modelos: [], releida: false,
          lectura: {
            codigo_pedido: null, tiene_iva: r.tiene_iva, iva_condicion: r.tiene_iva ? "discriminado" : "no_dice", precios: r.items_mapeados,
            renglones_sin_aparear: r.items_no_mapeados.map((x) => ({ descripcion: x.descripcion_archivo, precio_texto: String(x.precio_sin_iva) })),
            total_lista: null, descuento_porcentaje: null, descuento_monto: null, total_final: null, forma_pago: null, plazo_entrega: null,
            validez: null, flete: "no_dice", flete_monto: null, observaciones: null, confianza: "media",
            confianza_motivo: "Planilla leída sin IA (falta ANTHROPIC_API_KEY): solo los precios.", moneda: "ARS",
          },
        };
      }
    }
    return { ok: false, modelos: [], razon: "La lectura con IA no está configurada en el servidor (falta ANTHROPIC_API_KEY)." };
  }

  const contenido = [];
  for (const a of archivos) contenido.push(...buildContentParts(a.buffer, a.mimetype));
  if (String(texto || "").trim()) contenido.push({ type: "text", text: `Lo que escribió el proveedor en el mensaje:\n${String(texto).trim()}` });
  contenido.push({ type: "text", text: instrucciones(renglones, codigos) });

  const modelos = [modeloRapido()];
  const primera = await llamar(modeloRapido(), contenido);
  const motivo = motivoParaReleer(primera);
  let elegida = primera, modelo = modeloRapido(), releida = false;
  if (motivo) {
    console.log(`🔁 Se relee con ${modeloFino()}: ${modeloRapido()} ${motivo}`);
    modelos.push(modeloFino());
    const segunda = await llamar(modeloFino(), contenido);
    releida = true;
    // La del modelo fino, si se pudo leer; si no, la primera (aunque sea dudosa).
    if (segunda.ok) { elegida = segunda; modelo = modeloFino(); }
  }
  if (!elegida.ok) return { ok: false, modelos, releida, razon: elegida.razon };
  return { ok: true, modelo, modelos, releida, motivo_relectura: motivo, lectura: normalizarLectura(elegida.datos, renglones) };
}
