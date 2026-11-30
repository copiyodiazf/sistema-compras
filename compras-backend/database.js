import { Sequelize, DataTypes } from "sequelize";
import dotenv from "dotenv";
dotenv.config();

const isProduction = process.env.NODE_ENV === "production";

// El sql_mode con el que corre Aiven. El MariaDB de desarrollo es mas
// permisivo, y esa diferencia ya costo un despliegue: una consulta con un
// GROUP BY invalido paso las 1107 pruebas y fallo recien en produccion, con
// "Expression #1 of SELECT list is not in GROUP BY clause".
//
// Se fija tambien en test y en desarrollo para que una consulta que no le va a
// gustar a produccion falle aca, que es donde sale barato.
const SQL_MODE_ESTRICTO = [
  "ONLY_FULL_GROUP_BY",
  "STRICT_TRANS_TABLES",
  "NO_ZERO_IN_DATE",
  "NO_ZERO_DATE",
  "ERROR_FOR_DIVISION_BY_ZERO",
  "NO_ENGINE_SUBSTITUTION",
].join(",");

const sequelize = new Sequelize(
  process.env.DB_NAME,
  process.env.DB_USER,
  process.env.DB_PASSWORD,
  {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    dialect: "mysql",
    logging: false,
    // Con DB_CA_CERT (el certificado de la autoridad que da Aiven, el texto
    // PEM entero) se verifica que del otro lado esté de verdad la base: sin
    // eso la conexión va cifrada, pero alguien en el medio podía hacerse pasar
    // por ella y quedarse con la contraseña. Sin la variable, como antes.
    dialectOptions: isProduction
      ? {
          ssl: process.env.DB_CA_CERT
            // En el panel de Render el PEM puede quedar en una línea con "\n" escritos.
            ? { require: true, rejectUnauthorized: true, ca: process.env.DB_CA_CERT.replace(/\\n/g, "\n") }
            : { require: true, rejectUnauthorized: false },
          connectTimeout: 30000,
        }
      : {
          connectTimeout: 30000,
        },
    // Se aplica en cada conexion nueva del pool, no una sola vez: el sql_mode
    // es por sesion, y una conexion reciclada sin esto correria permisiva.
    hooks: {
      afterConnect: async (conexion) => {
        try {
          await conexion.promise().query(`SET SESSION sql_mode = '${SQL_MODE_ESTRICTO}'`);
        } catch {
          // Si el motor no acepta algun modo, se sigue: es una red de
          // seguridad para desarrollo, no puede impedir que el sistema arranque.
        }
      },
    },
    pool: {
      max: 5,
      min: 1,
      acquire: 60000,
      idle: 30000,
      evict: 30000,
    },
  }
);

export { sequelize, DataTypes };