// El listado de proveedores: un CUIT es un solo proveedor.

import { Op } from "sequelize";
import Proveedor from "../models/Proveedor.js";
import { normalizarCuit } from "./validacion.js";

/** El proveedor que ya tiene ese CUIT (salvo el propio, al editar). */
export async function proveedorConCuit(cuit, salvoId = null) {
  const c = normalizarCuit(cuit);
  if (!c) return null;
  const where = { cuit: c };
  if (salvoId) where.id = { [Op.ne]: salvoId };
  return Proveedor.findOne({ where });
}
