import { Umzug, SequelizeStorage } from "umzug";
import { Sequelize } from "sequelize";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { sequelize } from "./database.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Motor de migraciones.
// - Las migraciones viven en ./migrations/*.mjs y exportan `up` y `down`.
// - El estado (qué migración ya corrió) se guarda en la tabla SequelizeMeta.
// - El contexto que reciben es { queryInterface, Sequelize } para poder
//   crear/alterar columnas y usar los tipos de datos.
export const migrator = new Umzug({
  migrations: {
    glob: ["migrations/*.mjs", { cwd: __dirname }],
    resolve: ({ name, path: migPath, context }) => ({
      name,
      up: async () => {
        const mod = await import(pathToFileURL(migPath).href);
        return mod.up(context);
      },
      down: async () => {
        const mod = await import(pathToFileURL(migPath).href);
        return mod.down(context);
      },
    }),
  },
  context: { queryInterface: sequelize.getQueryInterface(), Sequelize },
  storage: new SequelizeStorage({ sequelize }),
  logger: console,
});
