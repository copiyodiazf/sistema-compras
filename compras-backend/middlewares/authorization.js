// Los roles del Sistema de Compras.
//
// Es un sistema aparte del de Costos (pedido de José, 29/11/2026): las
// contadoras y los socios trabajan en Costos y no entran acá; los de compras
// trabajan acá y no entran a Costos. Nadie cruza: un socio que quiera mirar
// Compras necesita una cuenta de este sistema.
//
//   admin            da de alta a los usuarios y puede todo lo de compras
//   jefe_obra        pide los materiales: crea las notas de pedido y se las manda a Compras
//   compras          revisa las notas (subnotas y proveedores), las autoriza o las
//                    devuelve, cotiza con los proveedores, compara y adjudica
//   control_gestion  desde el circuito nuevo (02/12/2026) ya no interviene: la
//                    nota va directo a Compras. El rol queda y puede mirar.
const ROLES = {
  ADMIN: "admin",
  JEFE_OBRA: "jefe_obra",
  CONTROL_GESTION: "control_gestion",
  COMPRAS: "compras",
};

function hasRole(allowedRoles) {
  return (req, res, next) => {
    if (!req.user || !req.user.rol) {
      return res.status(403).json({ error: "Permiso denegado. Rol no definido." });
    }
    const userRole = String(req.user.rol).toLowerCase().trim();
    const roles = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles];
    if (!roles.length) return next();
    if (roles.map((r) => r.toLowerCase()).includes(userRole)) return next();
    return res.status(403).json({ error: "Permiso denegado. Rol sin autorización." });
  };
}

export { hasRole, ROLES };
