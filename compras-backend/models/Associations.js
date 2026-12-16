// Las relaciones entre las tablas del Sistema de Compras. Son las mismas que
// tenían estas tablas cuando vivían en el Sistema de Costos (hasta noviembre
// de 2026), sin las de gastos, cheques y pagos, que no son de este sistema, y
// con las subnotas del circuito nuevo (02/12/2026).
import Obra from "./Obra.js";
import Usuario from "./Usuario.js";
import Proveedor from "./Proveedor.js";
import Rubro from "./Rubro.js";
import ProveedorRubro from "./ProveedorRubro.js";
import ProveedorContacto from "./ProveedorContacto.js";
import NotaPedido from "./NotaPedido.js";
import NotaPedidoItem from "./NotaPedidoItem.js";
import Subnota from "./Subnota.js";
import Cotizacion from "./Cotizacion.js";
import CotizacionItem from "./CotizacionItem.js";
import "./ItemGlosario.js";

// NotaPedido — Obra (N:1). Las obras son de Compras (routes/obras.js). Sin
// restricción en la base: una obra con notas no se borra (la ruta lo impide),
// y las notas traídas de Costos en la mudanza llegan con sus obras.
Obra.hasMany(NotaPedido, { foreignKey: "obra_id", as: "notasPedido", constraints: false });
NotaPedido.belongsTo(Obra, { foreignKey: "obra_id", as: "obra", constraints: false });

// NotaPedido — Usuario creador (N:1)
Usuario.hasMany(NotaPedido, { foreignKey: "creado_por_id", as: "notasPedidoCreadas" });
NotaPedido.belongsTo(Usuario, { foreignKey: "creado_por_id", as: "creadoPor" });

// NotaPedido — NotaPedidoItem (1:N)
NotaPedido.hasMany(NotaPedidoItem, { foreignKey: "nota_pedido_id", as: "items" });
NotaPedidoItem.belongsTo(NotaPedido, { foreignKey: "nota_pedido_id", as: "notaPedido" });

// NotaPedidoItem — Rubro (N:1)
Rubro.hasMany(NotaPedidoItem, { foreignKey: "rubro_id", as: "items" });
NotaPedidoItem.belongsTo(Rubro, { foreignKey: "rubro_id", as: "rubro" });

// Proveedor — ProveedorRubro — Rubro (M:N via join explícito)
Proveedor.hasMany(ProveedorRubro, { foreignKey: "proveedor_id", as: "proveedorRubros" });
ProveedorRubro.belongsTo(Proveedor, { foreignKey: "proveedor_id", as: "proveedor" });
Rubro.hasMany(ProveedorRubro, { foreignKey: "rubro_id", as: "proveedorRubros" });
ProveedorRubro.belongsTo(Rubro, { foreignKey: "rubro_id", as: "rubro" });

// Proveedor — sus teléfonos de WhatsApp (1:N; 15/12/2026). Uno es el principal.
Proveedor.hasMany(ProveedorContacto, { foreignKey: "proveedor_id", as: "contactos" });
ProveedorContacto.belongsTo(Proveedor, { foreignKey: "proveedor_id", as: "proveedor" });

// Las subnotas (models/Subnota.js). Sin restricciones en la base, a propósito:
// las columnas nuevas de las tablas que ya existían las agrega una migración
// (sin claves foráneas), y una base nueva tiene que quedar igual que esa. Las
// rutas borran lo que cuelga de cada una.
NotaPedido.hasMany(Subnota, { foreignKey: "nota_pedido_id", as: "subnotas", constraints: false });
Subnota.belongsTo(NotaPedido, { foreignKey: "nota_pedido_id", as: "notaPedido", constraints: false });
Subnota.belongsTo(Rubro, { foreignKey: "rubro_id", as: "rubro", constraints: false });
Subnota.hasMany(NotaPedidoItem, { foreignKey: "subnota_id", as: "items", constraints: false });
NotaPedidoItem.belongsTo(Subnota, { foreignKey: "subnota_id", as: "subnota", constraints: false });
Subnota.hasMany(Cotizacion, { foreignKey: "subnota_id", as: "cotizaciones", constraints: false });
Cotizacion.belongsTo(Subnota, { foreignKey: "subnota_id", as: "subnota", constraints: false });

// NotaPedido — Cotizacion (1:N)
NotaPedido.hasMany(Cotizacion, { foreignKey: "nota_pedido_id", as: "cotizaciones" });
Cotizacion.belongsTo(NotaPedido, { foreignKey: "nota_pedido_id", as: "notaPedido" });

// Proveedor — Cotizacion (1:N)
Proveedor.hasMany(Cotizacion, { foreignKey: "proveedor_id", as: "cotizaciones" });
Cotizacion.belongsTo(Proveedor, { foreignKey: "proveedor_id", as: "proveedor" });

// Cotizacion — CotizacionItem (1:N)
Cotizacion.hasMany(CotizacionItem, { foreignKey: "cotizacion_id", as: "items" });
CotizacionItem.belongsTo(Cotizacion, { foreignKey: "cotizacion_id", as: "cotizacion" });

// CotizacionItem — NotaPedidoItem (N:1)
NotaPedidoItem.hasMany(CotizacionItem, { foreignKey: "nota_pedido_item_id", as: "cotizacionItems" });
CotizacionItem.belongsTo(NotaPedidoItem, { foreignKey: "nota_pedido_item_id", as: "notaPedidoItem" });
