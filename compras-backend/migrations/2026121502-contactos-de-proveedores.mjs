// Varios teléfonos por proveedor (José, 15/12/2026): la tabla
// proveedor_contactos (models/ProveedorContacto.js). El pedido sale al
// principal y la respuesta se reconoce de cualquiera.
//
// La tabla la crea sync() al arrancar; si no estuviera, se crea acá. Después,
// cada proveedor que tiene teléfono y todavía ningún contacto pasa a tener ese
// teléfono como su contacto principal. Idempotente: la segunda vez no hay nada
// que pasar.

export async function up({ queryInterface, Sequelize }) {
  const tablas = (await queryInterface.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
  if (!tablas.includes("proveedores")) return;
  if (!tablas.includes("proveedor_contactos")) {
    await queryInterface.createTable("proveedor_contactos", {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      proveedor_id: { type: Sequelize.INTEGER, allowNull: false },
      nombre: { type: Sequelize.STRING, allowNull: true },
      telefono: { type: Sequelize.STRING, allowNull: false },
      principal: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    console.log("   ✅ tabla proveedor_contactos");
  }
  const [r] = await queryInterface.sequelize.query(`
    INSERT INTO proveedor_contactos (proveedor_id, nombre, telefono, principal, createdAt, updatedAt)
    SELECT p.id, NULL, p.telefono, 1, NOW(), NOW()
      FROM proveedores p
     WHERE p.telefono IS NOT NULL AND TRIM(p.telefono) <> ''
       AND NOT EXISTS (SELECT 1 FROM proveedor_contactos c WHERE c.proveedor_id = p.id)`);
  const n = r?.affectedRows ?? 0;
  if (n) console.log(`   ✅ ${n} teléfono(s) de proveedor pasados a contacto principal`);
}

export async function down({ queryInterface }) {
  const tablas = (await queryInterface.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
  if (tablas.includes("proveedor_contactos")) await queryInterface.dropTable("proveedor_contactos");
}
