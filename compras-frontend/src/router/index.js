import { createRouter, createWebHashHistory } from "vue-router";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore";

import LoginView from "../views/LoginView.vue";
import DashboardView from "../views/DashboardView.vue";
import CambiarPasswordView from "../views/CambiarPasswordView.vue";
import CrearUsuarioView from "../views/CrearUsuarioView.vue";
import NotasPedidoView from "../views/NotasPedidoView.vue";
import AgregarNotaPedidoView from "../views/AgregarNotaPedidoView.vue";
import NotaPedidoDetalleView from "../views/NotaPedidoDetalleView.vue";
import ProveedoresView from "../views/ProveedoresView.vue";
import RubrosView from "../views/RubrosView.vue";
import PedidosCotizacionView from "../views/PedidosCotizacionView.vue";
import CuadroComparativoView from "../views/CuadroComparativoView.vue";
import CuadrosComparativosView from "../views/CuadrosComparativosView.vue";
import GlosarioView from "../views/GlosarioView.vue";
import ObrasView from "../views/ObrasView.vue";

// Las pantallas del circuito de compras (circuito nuevo, 02/12/2026: la nota va
// del jefe de obra directo a Compras, dividida en subnotas).
const routes = [
  { path: "/", name: "Login", component: LoginView, meta: { requiresAuth: false } },
  {
    path: "/dashboard",
    name: "Dashboard",
    component: DashboardView,
    meta: { requiresAuth: true },
    children: [
      // A dónde va cada uno al entrar lo decide el guardia de abajo.
      { path: "", name: "DashboardHome", component: NotasPedidoView },
      { path: "mi-password", name: "CambiarPassword", component: CambiarPasswordView, meta: { requiresAuth: true } },
      { path: "usuarios", name: "CrearUsuario", component: CrearUsuarioView, meta: { requiresAuth: true, requiresRole: "isAdmin" } },

      // ── Notas de pedido ──────────────────────────────────────────────────
      { path: "notas-pedido", name: "NotasPedido", component: NotasPedidoView, meta: { requiresAuth: true, requiresRole: "canAccessNotas" } },
      { path: "notas-pedido/nueva", name: "NuevaNotaPedido", component: AgregarNotaPedidoView, meta: { requiresAuth: true, requiresRole: "canCreateNota" } },
      { path: "notas-pedido/:notaId(\\d+)/editar", name: "EditarNotaPedido", component: AgregarNotaPedidoView, props: true, meta: { requiresAuth: true, requiresRole: "canCreateNota" } },
      { path: "notas-pedido/:notaId(\\d+)", name: "NotaPedidoDetalle", component: NotaPedidoDetalleView, props: true, meta: { requiresAuth: true, requiresRole: "canAccessNotas" } },
      // Los pedidos a los proveedores (subnota × proveedor): reenviar, a mano, cargar o subir el presupuesto.
      { path: "notas-pedido/:notaId(\\d+)/pedidos", name: "PedidosNota", component: PedidosCotizacionView, props: true, meta: { requiresAuth: true, requiresRole: "canEnterCotizaciones" } },
      { path: "notas-pedido/:notaId(\\d+)/comparativo", name: "CuadroComparativo", component: CuadroComparativoView, props: true, meta: { requiresAuth: true, requiresRole: "canVerCuadros" } },

      // ── Las mismas, dentro de una obra (el panel lateral) ───────────────
      { path: "obra/:obraId(\\d+)/notas-pedido", name: "NotasPedidoObra", component: NotasPedidoView, props: true, meta: { requiresAuth: true, requiresRole: "canAccessNotas" } },
      { path: "obra/:obraId(\\d+)/notas-pedido/nueva", name: "NuevaNotaPedidoObra", component: AgregarNotaPedidoView, props: true, meta: { requiresAuth: true, requiresRole: "canCreateNota" } },
      { path: "obra/:obraId(\\d+)/notas-pedido/:notaId(\\d+)/editar", name: "EditarNotaPedidoObra", component: AgregarNotaPedidoView, props: true, meta: { requiresAuth: true, requiresRole: "canCreateNota" } },
      { path: "obra/:obraId(\\d+)/notas-pedido/:notaId(\\d+)", name: "NotaPedidoDetalleObra", component: NotaPedidoDetalleView, props: true, meta: { requiresAuth: true, requiresRole: "canAccessNotas" } },
      { path: "obra/:obraId(\\d+)/notas-pedido/:notaId(\\d+)/pedidos", name: "PedidosNotaObra", component: PedidosCotizacionView, props: true, meta: { requiresAuth: true, requiresRole: "canEnterCotizaciones" } },
      { path: "obra/:obraId(\\d+)/notas-pedido/:notaId(\\d+)/comparativo", name: "CuadroComparativoObra", component: CuadroComparativoView, props: true, meta: { requiresAuth: true, requiresRole: "canVerCuadros" } },

      // ── La bandeja de Compras: para autorizar, en cotización y cerradas ──
      { path: "cuadros-comparativos", name: "CuadrosComparativos", component: CuadrosComparativosView, meta: { requiresAuth: true, requiresRole: "canVerCuadros" } },
      { path: "obra/:obraId(\\d+)/cuadros-comparativos", name: "CuadrosComparativosObra", component: CuadrosComparativosView, props: true, meta: { requiresAuth: true, requiresRole: "canVerCuadros" } },

      // ── Listados ─────────────────────────────────────────────────────────
      { path: "obras", name: "Obras", component: ObrasView, meta: { requiresAuth: true, requiresRole: "canManageObras" } },
      { path: "proveedores", name: "Proveedores", component: ProveedoresView, meta: { requiresAuth: true, requiresRole: "canViewProveedores" } },
      { path: "rubros", name: "Rubros", component: RubrosView, meta: { requiresAuth: true, requiresRole: "canVerRubros" } },
      { path: "glosario", name: "Glosario", component: GlosarioView, meta: { requiresAuth: true, requiresRole: "canManageGlosario" } },
    ],
  },
];

const router = createRouter({ history: createWebHashHistory(), routes });

router.beforeEach((to, from, next) => {
  const authStore = useAuthStore();
  const requiresAuth = to.matched.some((r) => r.meta.requiresAuth);
  const requiresRole = to.matched.map((r) => r.meta.requiresRole).filter(Boolean).pop();

  if (requiresAuth && !authStore.isLoggedIn) return next({ name: "Login" });
  if (requiresRole && !authStore[requiresRole]) {
    useToast().warning("Acceso denegado. Rol sin autorización.");
    return next({ name: "DashboardHome" });
  }
  if (to.name === "Login" && authStore.isLoggedIn) return next({ name: "DashboardHome" });

  // La contraseña con la que la creó el administrador se cambia antes de
  // trabajar: si no, el administrador la conoce y puede entrar como esa persona.
  if (authStore.isLoggedIn && to.name !== "CambiarPassword" &&
      localStorage.getItem("debe_cambiar_password") === "true") {
    useToast().info("Antes de seguir, cambiá la contraseña que te dio el administrador.");
    return next({ name: "CambiarPassword" });
  }

  // Al entrar, cada uno a lo suyo: Compras a su bandeja (las notas para
  // autorizar y las que están en cotización); los demás, a las notas de pedido.
  if (to.name === "DashboardHome" && authStore.isLoggedIn) {
    if (authStore.isCompras) return next({ name: "CuadrosComparativos" });
    return next({ name: "NotasPedido" });
  }

  next();
});

export default router;
