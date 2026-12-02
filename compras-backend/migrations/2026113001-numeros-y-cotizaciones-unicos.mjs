// Número de nota y cotización por proveedor, sin repetir (revisión del 30/11/2026).
//
// - notas_pedido.numero: el número se reservaba al abrir el formulario y dos
//   jefes de obra que lo abrían a la vez guardaban dos notas con el mismo.
// - cotizaciones (nota, proveedor): cada guardado de precios creaba otra
//   cotización del mismo proveedor y el cuadro podía mostrar el precio viejo.
//
// Las rutas ya lo evitan; el índice es el candado de la base. En una base nueva
// lo crea sync() desde el modelo y acá no se hace nada. Si la base ya tuviera
// repetidos, no se puede crear: se avisa y se sigue (el servidor tiene que
// arrancar igual), y hay que corregirlos a mano.
//
// La tabla adjudicaciones es nueva: la crea sync() al arrancar.
const PASOS = [
  { tabla: "notas_pedido", campos: ["numero"], nombre: "notas_pedido_numero_unico" },
  { tabla: "cotizaciones", campos: ["nota_pedido_id", "proveedor_id"], nombre: "cotizaciones_nota_proveedor_unico" },
];

async function indiceUnico(qi, tabla, campos) {
  const indices = await qi.showIndex(tabla);
  return indices.find((i) => i.unique && (i.fields || []).map((f) => f.attribute).join(",") === campos.join(",")) || null;
}

async function tablas(qi) {
  return (await qi.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
}

export async function up({ queryInterface }) {
  const qi = queryInterface;
  const hay = await tablas(qi);
  for (const p of PASOS) {
    if (!hay.includes(p.tabla)) continue;
    if (await indiceUnico(qi, p.tabla, p.campos)) continue;
    const columnas = p.campos.map((c) => `\`${c}\``).join(", ");
    const [rep] = await qi.sequelize.query(
      `SELECT COUNT(*) AS n FROM (SELECT 1 FROM \`${p.tabla}\` GROUP BY ${columnas} HAVING COUNT(*) > 1) x`
    );
    if (Number(rep[0]?.n) > 0) {
      console.warn(`⚠️  ${p.tabla}: hay ${rep[0].n} grupo(s) repetidos en (${p.campos.join(", ")}); no se agrega el índice único. Corregirlos a mano.`);
      continue;
    }
    await qi.addIndex(p.tabla, p.campos, { name: p.nombre, unique: true });
    console.log(`✅ ${p.tabla}: (${p.campos.join(", ")}) ya no se repite`);
  }
}

export async function down({ queryInterface }) {
  const qi = queryInterface;
  const hay = await tablas(qi);
  for (const p of PASOS) {
    if (!hay.includes(p.tabla)) continue;
    const i = await indiceUnico(qi, p.tabla, p.campos);
    if (i?.name === p.nombre) await qi.removeIndex(p.tabla, p.nombre);
  }
}
