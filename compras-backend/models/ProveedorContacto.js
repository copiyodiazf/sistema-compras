import { sequelize, DataTypes } from "../database.js";

// Los teléfonos de WhatsApp de un proveedor (José, 15/12/2026). Un negocio
// tiene varias personas que cotizan (Lo Bruno: Gimena, Analía, logística...).
// El pedido de cotización sale al PRINCIPAL, y la respuesta se reconoce venga
// del teléfono que venga (utils/respuestas.js → proveedorPorTelefono).
// `proveedores.telefono` sigue guardando el del principal: es el que usan el
// envío, el "mandar a mano" y el orden de los propuestos (utils/contactosProveedor.js
// lo mantiene al día).
const ProveedorContacto = sequelize.define(
  "ProveedorContacto",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    proveedor_id: { type: DataTypes.INTEGER, allowNull: false },
    // Quién es: "Gimena", "Logística". Puede quedar vacío.
    nombre: { type: DataTypes.STRING, allowNull: true },
    telefono: { type: DataTypes.STRING, allowNull: false },
    principal: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  { tableName: "proveedor_contactos", freezeTableName: true, timestamps: true }
);

export default ProveedorContacto;
