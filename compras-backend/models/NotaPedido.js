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
  { tableName: "notas_pedido", freezeTableName: true, timestamps: true }
);

export default NotaPedido;
