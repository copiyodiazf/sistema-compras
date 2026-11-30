import { sequelize, DataTypes } from "../database.js";

const CotizacionItem = sequelize.define(
  "CotizacionItem",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    cotizacion_id: { type: DataTypes.INTEGER, allowNull: false },
    nota_pedido_item_id: { type: DataTypes.INTEGER, allowNull: false },
    precio_unitario: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    cantidad: { type: DataTypes.DECIMAL(10, 3), allowNull: true },
    total: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    precio_con_iva: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    total_con_iva: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    observaciones: { type: DataTypes.TEXT, allowNull: true },
  },
  { tableName: "cotizacion_items", freezeTableName: true, timestamps: true }
);

export default CotizacionItem;
