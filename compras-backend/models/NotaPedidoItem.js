import { sequelize, DataTypes } from "../database.js";

const NotaPedidoItem = sequelize.define(
  "NotaPedidoItem",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    nota_pedido_id: { type: DataTypes.INTEGER, allowNull: false },
    rubro_id: { type: DataTypes.INTEGER, allowNull: false },
    descripcion: { type: DataTypes.STRING, allowNull: false },
    cantidad: { type: DataTypes.DECIMAL(10, 3), allowNull: false },
    unidad: { type: DataTypes.STRING, allowNull: false },
    observaciones: { type: DataTypes.TEXT, allowNull: true },
  },
  { tableName: "notas_pedido_items", freezeTableName: true, timestamps: true }
);

export default NotaPedidoItem;
