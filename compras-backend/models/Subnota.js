import { sequelize, DataTypes } from "../database.js";

// Una parte de la nota de pedido que se cotiza y se adjudica por separado
// (circuito nuevo, 02/12/2026).
//
// Cuando el jefe de obra manda la nota a Compras, el sistema la divide por
// rubro: los áridos van al corralón, los eléctricos a la ferretería. Compras
// puede mover renglones de una a otra, crear una nueva o renombrarla antes de
// autorizar. Cada subnota tiene su código, "<número de nota>-<n>" (por ejemplo
// NP-2026-0012-2): va en el PDF y en el WhatsApp, y es lo que permite saber a
// qué pedido contesta un proveedor que tiene varios abiertos.
//
// Los proveedores de cada subnota son sus cotizaciones (una por subnota y
// proveedor, models/Cotizacion.js), y la adjudicación es de la subnota: a quién
// se le compra esa parte. Reemplaza a la adjudicación por rubro del 30/11.
//
//   preparacion  la nota está "enviada": Compras la está armando
//   cotizando    salieron los pedidos (la nota está en cotización)
//   adjudicada   ya se eligió proveedor
export const ESTADOS_SUBNOTA = ["preparacion", "cotizando", "adjudicada"];

const Subnota = sequelize.define(
  "Subnota",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    nota_pedido_id: { type: DataTypes.INTEGER, allowNull: false },
    numero: { type: DataTypes.INTEGER, allowNull: false },
    // Se guarda y no se arma cada vez: es el que salió impreso en el pedido, y
    // tiene que seguir sirviendo aunque después le corrijan el número a la nota.
    codigo: { type: DataTypes.STRING, allowNull: false },
    nombre: { type: DataTypes.STRING, allowNull: false },
    // El rubro del que salió. Una que crea Compras a mano puede no tener.
    rubro_id: { type: DataTypes.INTEGER, allowNull: true },
    estado: { type: DataTypes.ENUM(...ESTADOS_SUBNOTA), allowNull: false, defaultValue: "preparacion" },
    adjudicada_cotizacion_id: { type: DataTypes.INTEGER, allowNull: true },
    adjudicada_por_id: { type: DataTypes.INTEGER, allowNull: true },
    adjudicada_at: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: "subnotas",
    freezeTableName: true,
    timestamps: true,
    // La tabla es nueva: la crea sync() con su índice. El número no se repite
    // dentro de la nota (de ahí sale el código).
    indexes: [{ name: "subnotas_nota_numero_unico", unique: true, fields: ["nota_pedido_id", "numero"] }],
  }
);

export default Subnota;
