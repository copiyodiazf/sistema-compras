import { sequelize, DataTypes } from "../database.js";
import Rubro from "./Rubro.js";

const ItemGlosario = sequelize.define(
  "ItemGlosario",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    nombre: { type: DataTypes.STRING, allowNull: false },
    unidad: { type: DataTypes.STRING, allowNull: false },
    rubro_id: { type: DataTypes.INTEGER, allowNull: false },
    activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  { tableName: "items_glosario", freezeTableName: true, timestamps: true }
);

ItemGlosario.belongsTo(Rubro, { as: "rubro", foreignKey: "rubro_id" });

export default ItemGlosario;
