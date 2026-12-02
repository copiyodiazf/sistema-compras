import { sequelize, DataTypes } from "../database.js";

// estado: 'borrador' | 'pendiente_gestion' | 'aprobada' | 'rechazada'

const NotaPedido = sequelize.define(
  "NotaPedido",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    numero: { type: DataTypes.STRING, allowNull: false },
    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    obra_id: { type: DataTypes.INTEGER, allowNull: false },
    estado: {
      type: DataTypes.ENUM("borrador", "pendiente_gestion", "aprobada", "rechazada"),
      allowNull: false,
      defaultValue: "borrador",
    },
    creado_por_id: { type: DataTypes.INTEGER, allowNull: false },
    notas_gestion: { type: DataTypes.TEXT, allowNull: true },
    motivo_rechazo: { type: DataTypes.TEXT, allowNull: true },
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
