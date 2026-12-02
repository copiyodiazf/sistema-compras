import { sequelize, DataTypes } from "../database.js";

// El recorrido de una nota de pedido (circuito nuevo, José, 02/12/2026: sin
// Control de Gestión, la nota va directo a Compras):
//
//   borrador       la está armando el jefe de obra
//   enviada        el jefe la mandó a Compras. El sistema la dividió en subnotas
//                  por rubro (models/Subnota.js) y Compras la revisa: mueve
//                  renglones, elige proveedores, y la autoriza o la devuelve
//   en_cotizacion  Compras la autorizó y salieron los pedidos a los proveedores
//   cerrada        todas las subnotas están adjudicadas
//   rechazada      Compras se la devolvió al jefe con un motivo: la puede
//                  corregir y volver a mandar (no queda trabada)
//
// Hasta el 02/12/2026 eran borrador → pendiente_gestion → aprobada; la migración
// 2026120201 pasa las viejas a enviada y en_cotizacion.
export const ESTADOS_NOTA = ["borrador", "enviada", "en_cotizacion", "cerrada", "rechazada"];

const NotaPedido = sequelize.define(
  "NotaPedido",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    numero: { type: DataTypes.STRING, allowNull: false },
    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    obra_id: { type: DataTypes.INTEGER, allowNull: false },
    estado: {
      type: DataTypes.ENUM(...ESTADOS_NOTA),
      allowNull: false,
      defaultValue: "borrador",
    },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: false },
    // Quedó del circuito con Control de Gestión (lo que anotaba al aprobar). No
    // se borra: es historia de las notas viejas.
    notas_gestion: { type: DataTypes.TEXT, allowNull: true },
    // Por qué Compras se la devolvió al jefe de obra.
    motivo_rechazo: { type: DataTypes.TEXT, allowNull: true },
    // Las columnas nuevas las agrega la migración 2026120201 en una base que ya
    // existía (sync() no toca las tablas que están).
    enviada_at: { type: DataTypes.DATE, allowNull: true },
    autorizada_at: { type: DataTypes.DATE, allowNull: true },
    autorizada_por_id: { type: DataTypes.INTEGER, allowNull: true },
    cerrada_at: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: "notas_pedido", freezeTableName: true, timestamps: true,
    // El número no se repite. Antes se reservaba al abrir el formulario y dos
    // jefes de obra que lo abrían a la vez guardaban dos notas con el mismo
    // (revisión del 30/11/2026). En una base que ya existía lo agrega la
    // migración 2026113001.
    indexes: [{ name: "notas_pedido_numero_unico", unique: true, fields: ["numero"] }],
  }
);

export default NotaPedido;
