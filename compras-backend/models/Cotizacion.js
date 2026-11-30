import { sequelize, DataTypes } from "../database.js";

// estado: 'pendiente' | 'recibida' | 'adjudicada'

const Cotizacion = sequelize.define(
  "Cotizacion",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    nota_pedido_id: { type: DataTypes.INTEGER, allowNull: false },
    proveedor_id: { type: DataTypes.INTEGER, allowNull: false },
    fecha: { type: DataTypes.DATEONLY, allowNull: true },
    observaciones: { type: DataTypes.TEXT, allowNull: true },
    estado: {
      type: DataTypes.ENUM("pendiente", "recibida", "adjudicada"),
      allowNull: false,
      defaultValue: "pendiente",
    },
    auto_leida: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      comment: "true si fue completada automáticamente por el webhook de WhatsApp",
    },
    tiene_iva: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    porcentaje_iva: {
      type: DataTypes.DECIMAL(5, 2),
      allowNull: false,
      defaultValue: 21.0,
    },
  },
  { tableName: "cotizaciones", freezeTableName: true, timestamps: true }
);

export default Cotizacion;
