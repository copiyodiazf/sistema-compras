import { defineStore } from "pinia";
import { jwtDecode } from "jwt-decode";

// La sesión del Sistema de Compras. Es otra que la de Costos: otro servidor,
// otra clave de firma, otros usuarios. Un token de Costos no sirve acá.
//
// Los roles (los mismos que el servidor, middlewares/authorization.js):
//   admin            da de alta a los usuarios y puede todo lo de compras
//   jefe_obra        crea las notas de pedido y se las manda a Compras
//   compras          revisa las notas, las autoriza (salen los pedidos) o las
//                    devuelve, cotiza, compara y adjudica
//   control_gestion  desde el circuito nuevo (02/12/2026) no interviene: mira

function readTokenFromStorage() {
  const token = localStorage.getItem("token");
  if (token) {
    try {
      const decoded = jwtDecode(token);
      if (decoded.exp * 1000 > Date.now()) {
        const rol = (decoded.rol || decoded.role || "").toLowerCase().trim();
        return { token, user: decoded, role: rol };
      } else {
        localStorage.removeItem("token");
      }
    } catch {
      localStorage.removeItem("token");
    }
  }
  return { token: null, user: null, role: null };
}

// Al vencer el token (8 h) la pantalla salía igual "logueada": todo fallaba y
// las listas quedaban vacías como si no hubiera nada. Ahora se cierra sola.
let vencimiento = null;
function programarVencimiento(decoded) {
  clearTimeout(vencimiento);
  const faltan = (decoded?.exp || 0) * 1000 - Date.now();
  if (faltan <= 0) return;
  vencimiento = setTimeout(() => {
    localStorage.removeItem("token");
    window.location.replace("/");
  }, Math.min(faltan, 2 ** 31 - 1));
}

const initialState = readTokenFromStorage();
if (initialState.user) programarVencimiento(initialState.user);

const tiene = (state, roles) => !!state.role && roles.includes(state.role.toLowerCase().trim());

export const useAuthStore = defineStore("auth", {
  state: () => ({
    token: initialState.token,
    user: initialState.user,
    role: initialState.role,
  }),
  getters: {
    isLoggedIn: (state) => !!state.token,
    isAdmin: (state) => tiene(state, ["admin"]),
    isJefeObra: (state) => tiene(state, ["jefe_obra"]),
    isControlGestion: (state) => tiene(state, ["control_gestion"]),
    isCompras: (state) => tiene(state, ["compras"]),
    // Las pantallas copiadas de Costos preguntan por "canModify" (imprimir la
    // solicitud). Acá no hay operador: es el administrador.
    canModify: (state) => tiene(state, ["admin"]),
    // Todos los de este sistema ven las notas de pedido.
    canAccessNotas: (state) => tiene(state, ["admin", "jefe_obra", "control_gestion", "compras"]),
    canCreateNota: (state) => tiene(state, ["admin", "jefe_obra"]),
    canManageGlosario: (state) => tiene(state, ["admin", "jefe_obra"]),
    // Autorizar la nota (y armar sus subnotas) o devolvérsela al jefe: Compras.
    canAutorizar: (state) => tiene(state, ["admin", "compras"]),
    canManageProveedores: (state) => tiene(state, ["admin", "compras"]),
    canViewProveedores: (state) => tiene(state, ["admin", "compras", "control_gestion"]),
    // Rubros: Compras elige los proveedores por defecto de cada uno (15/12/2026);
    // crear, renombrar o dar de baja un rubro sigue siendo del administrador.
    canVerRubros: (state) => tiene(state, ["admin", "compras"]),
    canEnterCotizaciones: (state) => tiene(state, ["admin", "compras"]),
    canVerCuadros: (state) => tiene(state, ["admin", "compras", "control_gestion"]),
    // Las obras son de Compras: las dan de alta el administrador y el jefe de obra.
    canManageObras: (state) => tiene(state, ["admin", "jefe_obra"]),
  },
  actions: {
    loadUserFromToken(token) {
      if (token) {
        try {
          const decoded = jwtDecode(token);
          const rol = (decoded.rol || decoded.role || "").toLowerCase().trim();
          this.user = decoded;
          this.role = rol;
          this.token = token;
          programarVencimiento(decoded);
        } catch {
          this.logout();
        }
      }
    },
    logout() {
      localStorage.removeItem("token");
      this.user = null;
      this.role = null;
      this.token = null;
      window.location.replace("/");
    },
  },
});
