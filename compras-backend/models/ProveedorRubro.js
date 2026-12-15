import { sequelize, DataTypes } from "../database.js";

const ProveedorRubro = sequelize.define(
  "ProveedorRubro",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    proveedor_id: { type: DataTypes.INTEGER, allowNull: false },
    rubro_id: { type: DataTypes.INTEGER, allowNull: false },
    // Se le pide cotización de entrada a cada subnota de este rubro, en este
    // orden (Rubros → Proveedores por defecto; José, 15/12/2026).
    por_defecto: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    orden: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "proveedores_rubros", freezeTableName: true, timestamps: false }
);

export default ProveedorRubro;
