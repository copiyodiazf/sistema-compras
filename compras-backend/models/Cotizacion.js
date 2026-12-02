import { sequelize, DataTypes } from "../database.js";

// estado: 'pendiente' | 'recibida' | 'adjudicada'
//   pendiente   se le pidió cotización (al aprobar la nota) y todavía no contestó
//   recibida    tiene precios
//   adjudicada  se le compra al menos un rubro (models/Adjudicacion.js dice cuál)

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
  {
    tableName: "cotizaciones", freezeTableName: true, timestamps: true,
    // Una cotización por proveedor y nota: lo que el proveedor manda después
    // (otro archivo, una corrección, los precios cargados a mano) completa o
    // corrige esa misma. Antes cada guardado creaba otra, el proveedor salía
    // dos veces y el cuadro podía mostrar el precio viejo (revisión del
    // 30/11/2026). En una base que ya existía lo agrega la migración 2026113001.
    indexes: [{ name: "cotizaciones_nota_proveedor_unico", unique: true, fields: ["nota_pedido_id", "proveedor_id"] }],
  }
);

export default Cotizacion;
