import { sequelize, DataTypes } from "../database.js";

// Las obras del Sistema de Compras. Son DE COMPRAS: se crean, se corrigen y se
// cierran acá, sin depender del Sistema de Costos (pedido de José, 29/11/2026:
// "que compras cree sus propias obras independientemente de costos"). Que una
// obra de Compras y una de Costos se llamen igual no las une: cada sistema
// tiene su lista.
//
// Una obra cerrada no se borra si tiene notas de pedido (son historia): queda
// inactiva y no se ofrece para notas nuevas. Sin notas, el administrador la
// puede borrar (una cargada por error).
const Obra = sequelize.define(
  "Obra",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    nombre: { type: DataTypes.STRING, allowNull: false },
    activa: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  { tableName: "obras", freezeTableName: true, timestamps: true }
);

export default Obra;
