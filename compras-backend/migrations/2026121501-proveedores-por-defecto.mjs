// Los proveedores POR DEFECTO de cada rubro (pedido de José, 15/12/2026). Al
// dividir una nota en subnotas se proponen 5 proveedores por subnota (antes 3),
// y Compras elige en Rubros quiénes son los de cada rubro y en qué orden. Si
// marca menos de 5, el sistema completa con otros del rubro.
//   proveedores_rubros.por_defecto  se le pide cotización de entrada
//   proveedores_rubros.orden        en qué orden se proponen los marcados
// Idempotente: una base nueva ya las trae de sync().

export async function up({ queryInterface, Sequelize }) {
  const tablas = (await queryInterface.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
  if (!tablas.includes("proveedores_rubros")) return;
  const cols = await queryInterface.describeTable("proveedores_rubros");
  if (!cols.por_defecto) {
    await queryInterface.addColumn("proveedores_rubros", "por_defecto", { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false });
    console.log("   ✅ proveedores_rubros.por_defecto");
  }
  if (!cols.orden) {
    await queryInterface.addColumn("proveedores_rubros", "orden", { type: Sequelize.INTEGER, allowNull: true });
    console.log("   ✅ proveedores_rubros.orden");
  }
}

export async function down({ queryInterface }) {
  const cols = await queryInterface.describeTable("proveedores_rubros");
  if (cols.orden) await queryInterface.removeColumn("proveedores_rubros", "orden");
  if (cols.por_defecto) await queryInterface.removeColumn("proveedores_rubros", "por_defecto");
}
