// La regla de lo que se trae del Sistema de Costos (solo proveedores con CUIT:
// las obras son de cada sistema), sin base ni servidores: es en esta función
// donde vive la lógica. Lo que más importa: que no haya ping-pong entre los dos
// servidores, y que el teléfono llegue (por él se reconoce al que contesta una
// cotización por WhatsApp).
import { planDeSincronizacion } from "../utils/sistemaCostos.js";

let ok = 0, fail = 0;
const check = (n, c, d = "") => { if (c) { console.log(`  ✅ ${n}`); ok++; } else { console.log(`  ❌ ${n} ${d}`); fail++; } };

console.log("\n── Proveedores");
{
  const viejo = "2026-01-01T00:00:00Z", nuevo = "2026-11-29T00:00:00Z";
  const locales = [{ id: 1, nombre: "Corralón San José", cuit: "20123456786", telefono: "5493850000000", email: null, updatedAt: viejo }];
  const remotos = [
    { nombre: "Corralón San José SRL", cuit: "20-12345678-6", telefono: "5493851111111", email: null, activo: true, updatedAt: nuevo },
    { nombre: "Sin CUIT", cuit: "", activo: true, updatedAt: nuevo },
    { nombre: "CUIT malo", cuit: "20123456785", activo: true, updatedAt: nuevo },
    { nombre: "Nuevo", cuit: "30712345671", activo: true, updatedAt: nuevo },
    { nombre: "Inactivo", cuit: "30500000011", activo: false, updatedAt: nuevo },
  ];
  const { crear, actualizar } = planDeSincronizacion(locales, remotos);
  check("solo se crean los de CUIT válido y activos", crear.map((p) => p.nombre).join() === "Nuevo", JSON.stringify(crear));
  check("el más nuevo de allá actualiza nombre y teléfono (por él se reconoce al que contesta por WhatsApp)",
    actualizar[0]?.cambios?.nombre === "Corralón San José SRL" && actualizar[0]?.cambios?.telefono === "5493851111111", JSON.stringify(actualizar));
  const vuelta = planDeSincronizacion(
    [{ ...locales[0], nombre: "Corralón San José SRL", telefono: "5493851111111", updatedAt: nuevo }],
    [{ nombre: "Corralón San José", cuit: "20123456786", telefono: "5493850000000", activo: true, updatedAt: viejo }]
  );
  check("el más viejo de allá no pisa (no hay ping-pong)", !vuelta.actualizar.length && !vuelta.crear.length);
}

console.log(`\n${ok} pasaron, ${fail} fallaron`);
process.exit(fail ? 1 : 0);
