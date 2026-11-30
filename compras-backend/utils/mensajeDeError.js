// Qué mostrarle a la persona cuando algo falla.
//
// Los lectores de archivos y la IA tiran errores con mensajes pensados para la
// contadora ("no reconozco el formato del resumen"), y esos sirven. Pero algunas
// rutas devolvían cualquier err.message, y un error de la base o de una conexión
// mostraba la consulta SQL, el usuario o el servidor de la base de asistencia
// (auditoría del 19/11/2026). Esos quedan en el log y la pantalla ve el texto
// genérico.
const DE_ADENTRO = /^(Sequelize|SqlError|MongoError|AxiosError|TypeError|ReferenceError|RangeError|SyntaxError)/;
const CODIGOS_DE_SISTEMA = /^(E[A-Z]{3,}|ER_[A-Z_]+|PROTOCOL_[A-Z_]+|HANDSHAKE_[A-Z_]+)$/;

export function mensajeParaPantalla(err, porDefecto) {
  if (!err?.message) return porDefecto;
  if (DE_ADENTRO.test(err.name || "") || err.sql || err.parent || err.original) return porDefecto;
  if (CODIGOS_DE_SISTEMA.test(String(err.code || ""))) return porDefecto;
  return err.message;
}
