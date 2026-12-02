// El circuito nuevo de la nota de pedido (José, 02/12/2026): sin Control de
// Gestión, la nota se divide en subnotas, una cotización por subnota y
// proveedor, WhatsApp por la API de Meta, lectura con IA de todo el documento
// y recotización con historial.
//
// En producción no había ninguna nota (ni en MDF ni en Falube), pero esto tiene
// que andar igual sobre una base que ya existe, y no hacer nada la segunda vez:
//
//   notas_pedido        estado nuevo (borrador, enviada, en_cotizacion, cerrada,
//                       rechazada): las viejas pendiente_gestion pasan a
//                       enviada y las aprobada a en_cotizacion. Fechas de envío,
//                       autorización y cierre.
//   notas_pedido_items  subnota_id (con índice).
//   cotizaciones        subnota_id, estados por_enviar y recotizando, el envío,
//                       las condiciones, la lectura con IA y el historial. El
//                       índice único pasa de (nota, proveedor) a (subnota,
//                       proveedor).
//   adjudicaciones      la adjudicación ahora es de la subnota: la tabla se
//                       borra si está vacía (si tuviera algo, se avisa y queda).
//   subnotas            la crea sync() al arrancar, antes que esta migración.
//
// Por qué los índices nuevos van acá y no en los modelos: sync() corre antes que
// las migraciones y agrega los índices que faltan; en una base vieja los
// intentaría crear sobre columnas que todavía no existen y el servidor no
// arrancaría.

const ESTADOS_NOTA = ["borrador", "enviada", "en_cotizacion", "cerrada", "rechazada"];
const NOTA_VIEJA_A_NUEVA = { pendiente_gestion: "enviada", aprobada: "en_cotizacion" };
const ESTADOS_NOTA_VIEJOS = ["borrador", "pendiente_gestion", "aprobada", "rechazada"];
const ESTADOS_COT = ["por_enviar", "pendiente", "recibida", "recotizando", "adjudicada"];
const ESTADOS_COT_VIEJOS = ["pendiente", "recibida", "adjudicada"];
const ESTADOS_ENVIO = ["sin_enviar", "enviado", "fallo", "para_mandar_a_mano", "a_mano"];

function columnasNuevas(S) {
  return {
    notas_pedido: {
      enviada_at: { type: S.DATE, allowNull: true },
      autorizada_at: { type: S.DATE, allowNull: true },
      autorizada_por_id: { type: S.INTEGER, allowNull: true },
      cerrada_at: { type: S.DATE, allowNull: true },
    },
    notas_pedido_items: {
      subnota_id: { type: S.INTEGER, allowNull: true },
    },
    cotizaciones: {
      subnota_id: { type: S.INTEGER, allowNull: true },
      envio_estado: { type: S.ENUM(...ESTADOS_ENVIO), allowNull: false, defaultValue: "sin_enviar" },
      envio_tipo: { type: S.STRING(20), allowNull: true },
      envio_via: { type: S.STRING(20), allowNull: true },
      envio_motivo: { type: S.TEXT, allowNull: true },
      envio_fecha: { type: S.DATE, allowNull: true },
      envio_mensaje_id: { type: S.STRING, allowNull: true },
      total_lista: { type: S.DECIMAL(15, 2), allowNull: true },
      descuento_porcentaje: { type: S.DECIMAL(6, 2), allowNull: true },
      descuento_monto: { type: S.DECIMAL(15, 2), allowNull: true },
      total_final: { type: S.DECIMAL(15, 2), allowNull: true },
      forma_pago: { type: S.STRING, allowNull: true },
      plazo_entrega: { type: S.STRING, allowNull: true },
      validez: { type: S.STRING, allowNull: true },
      flete: { type: S.STRING(20), allowNull: true },
      flete_monto: { type: S.DECIMAL(15, 2), allowNull: true },
      iva_condicion: { type: S.STRING(20), allowNull: true },
      lectura_modelo: { type: S.STRING(60), allowNull: true },
      lectura_confianza: { type: S.STRING(10), allowNull: true },
      lectura_motivo: { type: S.TEXT, allowNull: true },
      lectura_fecha: { type: S.DATE, allowNull: true },
      lectura: { type: S.TEXT("long"), allowNull: true },
      recibida_at: { type: S.DATE, allowNull: true },
      ronda: { type: S.INTEGER, allowNull: false, defaultValue: 1 },
      historial: { type: S.TEXT("long"), allowNull: true },
    },
  };
}

async function tablas(qi) {
  return (await qi.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName)).map((t) => String(t).toLowerCase());
}

const camposDe = (i) => (i.fields || []).map((f) => f.attribute);
async function indicePorCampos(qi, tabla, campos, { unico = null } = {}) {
  const indices = await qi.showIndex(tabla);
  return indices.find((i) => (unico === null || !!i.unique === unico) && camposDe(i).join(",") === campos.join(",")) || null;
}

// Los valores de un ENUM tal como lo describe la base: "ENUM('a','b')" → [a, b].
const valoresEnum = (tipo) => [...String(tipo || "").matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1].replace(/''/g, "'"));

/** Cambia el ENUM de una columna a `nuevos`, pasando antes los valores viejos. */
async function cambiarEnum(qi, S, tabla, columna, nuevos, mapa, { defaultValue }) {
  const desc = await qi.describeTable(tabla);
  const actuales = valoresEnum(desc[columna]?.type);
  if (actuales.join(",") === nuevos.join(",")) return false;
  // Primero los dos juntos, para poder pasar las filas sin perder ninguna...
  const juntos = [...nuevos, ...actuales.filter((v) => !nuevos.includes(v))];
  await qi.changeColumn(tabla, columna, { type: S.ENUM(...juntos), allowNull: false, defaultValue });
  for (const [viejo, nuevo] of Object.entries(mapa)) {
    const [r] = await qi.sequelize.query(`UPDATE \`${tabla}\` SET \`${columna}\` = ? WHERE \`${columna}\` = ?`, { replacements: [nuevo, viejo] });
    if (r?.affectedRows) console.log(`   ${tabla}: ${r.affectedRows} con "${viejo}" pasan a "${nuevo}"`);
  }
  // ...y después solo los nuevos. Si quedara algún valor que no está en ninguno
  // de los dos (no debería), va al primero: mejor eso que no arrancar.
  const sobran = juntos.filter((v) => !nuevos.includes(v));
  if (sobran.length) {
    await qi.sequelize.query(`UPDATE \`${tabla}\` SET \`${columna}\` = ? WHERE \`${columna}\` IN (?)`, { replacements: [defaultValue, sobran] });
  }
  await qi.changeColumn(tabla, columna, { type: S.ENUM(...nuevos), allowNull: false, defaultValue });
  console.log(`✅ ${tabla}.${columna}: ${nuevos.join(", ")}`);
  return true;
}

export async function up({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const S = Sequelize;
  const hay = await tablas(qi);

  // Las columnas nuevas (en una base creada hoy ya las puso sync()).
  for (const [tabla, cols] of Object.entries(columnasNuevas(S))) {
    if (!hay.includes(tabla)) continue;
    const desc = await qi.describeTable(tabla);
    for (const [col, def] of Object.entries(cols)) {
      if (desc[col]) continue;
      await qi.addColumn(tabla, col, def);
      console.log(`✅ ${tabla}.${col}`);
    }
  }

  if (hay.includes("notas_pedido")) {
    await cambiarEnum(qi, S, "notas_pedido", "estado", ESTADOS_NOTA, NOTA_VIEJA_A_NUEVA, { defaultValue: "borrador" });
  }

  if (hay.includes("notas_pedido_items") && !(await indicePorCampos(qi, "notas_pedido_items", ["subnota_id"]))) {
    await qi.addIndex("notas_pedido_items", ["subnota_id"], { name: "notas_pedido_items_subnota_id" });
  }

  if (hay.includes("cotizaciones")) {
    await cambiarEnum(qi, S, "cotizaciones", "estado", ESTADOS_COT, {}, { defaultValue: "pendiente" });

    // La clave foránea de la nota se apoyaba en el índice único (nota,
    // proveedor): MySQL no deja sacarlo si no hay otro índice que empiece por
    // nota_pedido_id.
    const indices = await qi.showIndex("cotizaciones");
    const viejo = indices.find((i) => i.unique && camposDe(i).join(",") === "nota_pedido_id,proveedor_id");
    if (viejo) {
      const otro = indices.find((i) => i !== viejo && camposDe(i)[0] === "nota_pedido_id");
      if (!otro) await qi.addIndex("cotizaciones", ["nota_pedido_id"], { name: "cotizaciones_nota_pedido_id" });
      await qi.removeIndex("cotizaciones", viejo.name);
      console.log("✅ cotizaciones: ya no es una por nota y proveedor (es una por subnota y proveedor)");
    }
    if (!(await indicePorCampos(qi, "cotizaciones", ["subnota_id", "proveedor_id"], { unico: true }))) {
      const [rep] = await qi.sequelize.query(
        "SELECT COUNT(*) AS n FROM (SELECT 1 FROM `cotizaciones` WHERE subnota_id IS NOT NULL GROUP BY subnota_id, proveedor_id HAVING COUNT(*) > 1) x"
      );
      if (Number(rep[0]?.n) > 0) {
        console.warn(`⚠️  cotizaciones: hay ${rep[0].n} proveedor(es) repetidos en una misma subnota; no se agrega el índice único. Corregirlos a mano.`);
      } else {
        await qi.addIndex("cotizaciones", ["subnota_id", "proveedor_id"], { name: "cotizaciones_subnota_proveedor_unico", unique: true });
        console.log("✅ cotizaciones: una por subnota y proveedor");
      }
    }
  }

  if (hay.includes("adjudicaciones")) {
    const [[{ n }]] = await qi.sequelize.query("SELECT COUNT(*) AS n FROM `adjudicaciones`");
    if (Number(n) === 0) {
      await qi.dropTable("adjudicaciones");
      console.log("✅ adjudicaciones: la adjudicación ahora es de la subnota (tabla vacía, borrada)");
    } else {
      console.warn(`⚠️  adjudicaciones tiene ${n} fila(s) del circuito anterior: queda como estaba, revisarla a mano.`);
    }
  }
}

export async function down({ queryInterface, Sequelize }) {
  const qi = queryInterface;
  const S = Sequelize;
  const hay = await tablas(qi);
  if (hay.includes("cotizaciones")) {
    const nuevo = await indicePorCampos(qi, "cotizaciones", ["subnota_id", "proveedor_id"], { unico: true });
    if (nuevo) await qi.removeIndex("cotizaciones", nuevo.name);
    await qi.sequelize.query("UPDATE `cotizaciones` SET estado = 'pendiente' WHERE estado IN ('por_enviar', 'recotizando')");
    await cambiarEnum(qi, S, "cotizaciones", "estado", ESTADOS_COT_VIEJOS, {}, { defaultValue: "pendiente" });
  }
  if (hay.includes("notas_pedido")) {
    await cambiarEnum(qi, S, "notas_pedido", "estado", ESTADOS_NOTA_VIEJOS,
      { enviada: "pendiente_gestion", en_cotizacion: "aprobada", cerrada: "aprobada" }, { defaultValue: "borrador" });
  }
  if (hay.includes("notas_pedido_items")) {
    const i = await indicePorCampos(qi, "notas_pedido_items", ["subnota_id"]);
    if (i) await qi.removeIndex("notas_pedido_items", i.name);
  }
  for (const [tabla, cols] of Object.entries(columnasNuevas(S))) {
    if (!hay.includes(tabla)) continue;
    const desc = await qi.describeTable(tabla);
    for (const col of Object.keys(cols)) if (desc[col]) await qi.removeColumn(tabla, col);
  }
  if (hay.includes("subnotas")) await qi.dropTable("subnotas");
}
