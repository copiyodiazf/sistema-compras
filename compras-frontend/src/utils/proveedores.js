// Ayudas para el listado de proveedores: CUIT con formato y con dígito verificador.
//
// Los proveedores con CUIT se comparten con el Sistema de Costos de la misma
// empresa (compras-backend/utils/sistemaCostos.js).

// Ya no hay una lista guardada en esta pantalla: se deja para que ProveedoresView
// la llame igual que en Costos.
export function olvidarProveedores() {}

const soloDigitos = (v) => String(v || "").replace(/\D/g, "");
const clave = (v) => String(v || "").trim().toLowerCase();

/** El proveedor por su nombre exacto (sin mayúsculas ni espacios de más). */
export function porNombre(lista, nombre) {
  const n = clave(nombre);
  return n ? (lista || []).find((p) => clave(p.nombre) === n) || null : null;
}

/** El proveedor por su CUIT, con o sin guiones. */
export function porCuit(lista, cuit) {
  const c = soloDigitos(cuit);
  return c.length === 11 ? (lista || []).find((p) => soloDigitos(p.cuit) === c) || null : null;
}

/** 20123456786 → 20-12345678-6, para mostrarlo como se lee. */
export function formatoCuit(cuit) {
  const d = soloDigitos(cuit);
  return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : cuit || "";
}

/** CUIT con dígito verificador: la misma cuenta que hace el servidor. */
export function cuitValido(cuit) {
  const d = soloDigitos(cuit);
  if (d.length !== 11) return false;
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const suma = pesos.reduce((s, p, i) => s + p * Number(d[i]), 0);
  let dv = 11 - (suma % 11);
  if (dv === 11) dv = 0;
  if (dv === 10) dv = 9;
  return dv === Number(d[10]);
}
