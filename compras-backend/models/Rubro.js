import { sequelize, DataTypes } from "../database.js";

const Rubro = sequelize.define(
  "Rubro",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    nombre: { type: DataTypes.STRING, allowNull: false },
    activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  { tableName: "rubros", freezeTableName: true, timestamps: true }
);

export default Rubro;
