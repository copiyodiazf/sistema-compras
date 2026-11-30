import { sequelize, DataTypes } from "../database.js";

const Usuario = sequelize.define(
  "Usuario",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    nombre: { type: DataTypes.STRING, allowNull: false },
    email: { type: DataTypes.STRING, allowNull: false, unique: true },
    password: { type: DataTypes.STRING, allowNull: false },
    rol: { type: DataTypes.STRING, allowNull: false, defaultValue: "operator" },

    // Marca a quien todavía usa la contraseña con la que lo creó el
    // administrador. Esa contraseña viajó por WhatsApp o por mail y quedó
    // escrita en el teléfono de dos personas: mientras no se cambie, la sabe
    // más gente que su dueño.
    //
    // No bloquea el acceso, avisa. Un bloqueo duro con un error dejaría a la
    // persona afuera del sistema sin poder hacer nada al respecto.
    debe_cambiar_password: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    password_cambiada_at: { type: DataTypes.DATE, allowNull: true },

    // Dado de baja: no puede entrar, pero no se borra. Borrarlo se llevaba sus
    // notas de pedido en cascada y dejaba cada gasto que cargó sin autor.
    activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    dado_de_baja_at: { type: DataTypes.DATE, allowNull: true },
  },
  { tableName: "usuarios", freezeTableName: true, timestamps: true }
);

export default Usuario;