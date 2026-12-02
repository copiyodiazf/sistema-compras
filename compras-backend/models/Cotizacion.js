import { sequelize, DataTypes } from "../database.js";

// Lo que se le pide a un proveedor por una subnota, y lo que contesta. Una por
// subnota y proveedor (circuito nuevo, 02/12/2026; antes era una por nota).
//
// estado
//   por_enviar   Compras la está armando (la nota está "enviada"): el proveedor
//                quedó elegido para esa subnota, todavía no se le mandó nada
//   pendiente    se le mandó el pedido y todavía no contestó
//   recibida     contestó: tiene precios o un total
//   recotizando  se le pidió que mejore el precio (ronda 2 en adelante); lo que
//                había contestado queda en el historial
//   adjudicada   se le compra la subnota (Subnota.adjudicada_cotizacion_id)
export const ESTADOS_COTIZACION = ["por_enviar", "pendiente", "recibida", "recotizando", "adjudicada"];

// envio_estado: qué pasó con el último mensaje (el pedido o el pedido de mejora)
//   sin_enviar          todavía no se mandó
//   enviado             salió por WhatsApp (envio_mensaje_id es el de Meta)
//   fallo               no salió (envio_motivo dice por qué): se puede reenviar o mandar a mano
//   para_mandar_a_mano  el WhatsApp del servidor no está configurado: la pantalla
//                       ofrece el link de WhatsApp con el texto y el PDF
//   a_mano              Compras avisó que lo mandó a mano
export const ESTADOS_ENVIO = ["sin_enviar", "enviado", "fallo", "para_mandar_a_mano", "a_mano"];

// Los importes de la cotización (total de lista, descuento, total final, flete)
// van CON IVA: es lo que se paga, y así se comparan todos con el mismo criterio
// (utils/cuadros.js). Los precios de cada renglón (CotizacionItem) van sin IVA,
// como siempre, con su versión con IVA al lado.

// Un JSON guardado como texto: el MariaDB de desarrollo no tiene el tipo JSON de
// MySQL y Sequelize lo devolvería como texto en uno y como objeto en el otro.
const json = (campo) => ({
  type: DataTypes.TEXT("long"),
  allowNull: true,
  get() {
    const v = this.getDataValue(campo);
    if (v === null || v === undefined || v === "") return null;
    try { return JSON.parse(v); } catch { return null; }
  },
  set(v) { this.setDataValue(campo, v === null || v === undefined ? null : JSON.stringify(v)); },
});

const Cotizacion = sequelize.define(
  "Cotizacion",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    nota_pedido_id: { type: DataTypes.INTEGER, allowNull: false },
    // Sin NOT NULL en la base: las cotizaciones de antes del 02/12 no tienen. Las
    // rutas no crean ninguna sin subnota.
    subnota_id: { type: DataTypes.INTEGER, allowNull: true },
    proveedor_id: { type: DataTypes.INTEGER, allowNull: false },
    fecha: { type: DataTypes.DATEONLY, allowNull: true },
    observaciones: { type: DataTypes.TEXT, allowNull: true },
    estado: {
      type: DataTypes.ENUM(...ESTADOS_COTIZACION),
      allowNull: false,
      defaultValue: "pendiente",
    },
    auto_leida: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      comment: "true si la última respuesta la leyó la IA (WhatsApp o un archivo subido)",
    },
    // true = el proveedor discrimina el IVA (sus precios son sin IVA).
    tiene_iva: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    porcentaje_iva: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 21.0 },

    // ── El envío del pedido (o del pedido de mejora) ──
    envio_estado: { type: DataTypes.ENUM(...ESTADOS_ENVIO), allowNull: false, defaultValue: "sin_enviar" },
    envio_tipo: { type: DataTypes.STRING(20), allowNull: true },      // "pedido" | "mejora"
    envio_via: { type: DataTypes.STRING(20), allowNull: true },       // "meta" | "ultramsg" | "a_mano"
    envio_motivo: { type: DataTypes.TEXT, allowNull: true },
    envio_fecha: { type: DataTypes.DATE, allowNull: true },
    envio_mensaje_id: { type: DataTypes.STRING, allowNull: true },

    // ── Las condiciones (las lee la IA de todo el documento; Compras las corrige) ──
    total_lista: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    descuento_porcentaje: { type: DataTypes.DECIMAL(6, 2), allowNull: true },
    descuento_monto: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    total_final: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    forma_pago: { type: DataTypes.STRING, allowNull: true },
    plazo_entrega: { type: DataTypes.STRING, allowNull: true },
    validez: { type: DataTypes.STRING, allowNull: true },
    flete: { type: DataTypes.STRING(20), allowNull: true },           // incluido | aparte | no_incluye | no_dice
    flete_monto: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    iva_condicion: { type: DataTypes.STRING(20), allowNull: true },   // incluido | discriminado | no_dice

    // ── La lectura con IA ──
    lectura_modelo: { type: DataTypes.STRING(60), allowNull: true },
    lectura_confianza: { type: DataTypes.STRING(10), allowNull: true }, // alta | media | baja
    lectura_motivo: { type: DataTypes.TEXT, allowNull: true },
    lectura_fecha: { type: DataTypes.DATE, allowNull: true },
    lectura: json("lectura"),

    recibida_at: { type: DataTypes.DATE, allowNull: true },

    // ── Recotización ──
    ronda: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    // Lo que había contestado en cada ronda anterior: precios, total final,
    // condiciones y fecha. El cuadro muestra "Ronda 2: bajó de $X a $Y".
    historial: json("historial"),
  },
  {
    tableName: "cotizaciones", freezeTableName: true, timestamps: true,
    // Una por subnota y proveedor: lo que el proveedor manda después (otro
    // archivo, una corrección, los precios cargados a mano) completa o corrige
    // esa misma. El índice único (subnota_id, proveedor_id) NO va acá: sync()
    // corre antes que las migraciones y en una base vieja trataría de crearlo
    // sobre una columna que todavía no existe. Lo agrega la migración
    // 2026120201, que también saca el de antes (nota, proveedor).
  }
);

export default Cotizacion;
