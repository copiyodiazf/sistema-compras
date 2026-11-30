import { sequelize, DataTypes } from "../database.js";

const ProveedorRubro = sequelize.define(
  "ProveedorRubro",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    proveedor_id: { type: DataTypes.INTEGER, allowNull: false },
    rubro_id: { type: DataTypes.INTEGER, allowNull: false },
  },
  { tableName: "proveedores_rubros", freezeTableName: true, timestamps: false }
);

export default ProveedorRubro;
