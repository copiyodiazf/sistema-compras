import { sequelize, DataTypes } from "../database.js";

const Proveedor = sequelize.define(
  "Proveedor",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    nombre: { type: DataTypes.STRING, allowNull: false },
    // ARCA identifica por CUIT; este sistema, por un nombre escrito a mano.
    // Sin el CUIT, "Corralon San Jose" y "CORRALON SAN JOSE SRL" no se cruzan
    // solos. Es lo que hace que el cruce contra Mis Comprobantes sea exacto en
    // vez de adivinado. Va en NULL para los que ya estan: se carga de a poco.
    cuit: { type: DataTypes.STRING(13), allowNull: true },
    telefono: { type: DataTypes.STRING, allowNull: true },
    email: { type: DataTypes.STRING, allowNull: true },
    activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  { tableName: "proveedores", freezeTableName: true, timestamps: true }
);

export default Proveedor;
