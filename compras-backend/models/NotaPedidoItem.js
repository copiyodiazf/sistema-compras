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
    // La subnota en que va el renglón (models/Subnota.js); vacío mientras la
    // nota es borrador. Sin índice declarado acá a propósito: sync() corre antes
    // que las migraciones y en una base vieja trataría de crearlo sobre una
    // columna que todavía no existe. Lo agrega la migración 2026120201.
    subnota_id: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "notas_pedido_items", freezeTableName: true, timestamps: true }
);

export default NotaPedidoItem;
