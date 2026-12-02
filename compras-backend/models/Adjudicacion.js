import { sequelize, DataTypes } from "../database.js";

// A qué proveedor se le compra cada rubro de una nota de pedido.
//
// Una nota puede pedir materiales de varios rubros (áridos al corralón,
// eléctricos a la ferretería) y cada rubro se adjudica por separado. Antes la
// adjudicación era de la cotización entera y había una sola por nota: al
// adjudicar el segundo rubro se perdía la del primero, aunque la pantalla
// preguntaba "¿Adjudicar la compra de este rubro?" (revisión del 30/11/2026).
//
// Una fila por nota y rubro (índice único): adjudicar otra vez el mismo rubro
// cambia el proveedor, no agrega otro.
const Adjudicacion = sequelize.define(
  "Adjudicacion",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    nota_pedido_id: { type: DataTypes.INTEGER, allowNull: false },
    rubro_id: { type: DataTypes.INTEGER, allowNull: false },
    cotizacion_id: { type: DataTypes.INTEGER, allowNull: false },
    adjudicado_por_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    tableName: "adjudicaciones",
    freezeTableName: true,
    timestamps: true,
    indexes: [{ name: "adjudicaciones_nota_rubro_unico", unique: true, fields: ["nota_pedido_id", "rubro_id"] }],
  }
);

export default Adjudicacion;
