<template>
  <div class="dashboard">
    <header class="header">
      <router-link :to="{ name: 'DashboardHome' }" class="ir-al-panel" title="Volver al inicio">
        <img :src="empresa.logo" :alt="empresa.nombre" class="logo" />
      </router-link>

      <div class="header-main-area">
        <h1 class="main-dashboard-title">
          <router-link :to="{ name: 'DashboardHome' }" class="titulo-link">{{ empresa.sistema }}</router-link>
        </h1>
        <!-- Pocos botones y directos: el Sistema de Compras tiene una sola tarea,
             el circuito de la nota de pedido, y cada rol ve solo lo suyo. -->
        <nav class="menus">
          <a v-for="b in botones" :key="b.ruta" :href="hrefDe(b.ruta)"
             :class="['btn-action', b.clase, { activo: esActual(b) }]" @click="clicEnBoton($event, b.ruta)">
            <i :class="['fas', b.icono]"></i> {{ b.texto }}
          </a>
        </nav>
      </div>

      <div class="user-profile-widget">
        <p class="welcome-text">¡Bienvenido!</p>
        <p class="user-name">{{ authStore.user?.nombre || authStore.user?.email }}</p>
        <p class="rol">{{ ROL[authStore.role] || authStore.role }}</p>
        <router-link :to="{ name: 'CambiarPassword' }" class="mi-clave">Cambiar mi contraseña</router-link>
        <button @click="authStore.logout()" class="btn-logout-visible" type="button">
          <span class="logout-icon">⎋</span>
          <span class="logout-text">Salir</span>
        </button>
      </div>

      <button class="hamburger" @click="sidebarOpen = !sidebarOpen" type="button">☰</button>
    </header>

    <div v-if="sidebarOpen" class="sidebar-overlay" @click="sidebarOpen = false"></div>

    <div class="main-content">
      <aside :class="['sidebar', { open: sidebarOpen }]">
        <h2 class="sidebar-title">Obras</h2>
        <ul class="obra-list">
          <li v-for="obra in obras" :key="obra.id" :class="{ selected: obra.id == obraActiva }" @click="seleccionarObra(obra.id)">
            <span class="icon">🏗</span>
            <a class="obra-nombre" :href="hrefObra(obra.id)" @click="clicEnObra($event)">{{ obra.nombre }}</a>
            <div v-if="obra.id == obraActiva" class="active-indicator"></div>
          </li>
        </ul>
        <p v-if="!cargandoObras && obras.length === 0" class="sin-obras">
          Todavía no hay obras abiertas.
        </p>
        <!-- Las obras son de Compras (no vienen de Costos): se dan de alta acá. -->
        <div v-if="authStore.canManageObras" class="pie-obras">
          <router-link :to="{ name: 'Obras', query: { alta: 1 } }" class="btn-sm btn-edit nueva-obra" @click="sidebarOpen = false">
            <i class="fas fa-plus"></i> Nueva obra
          </router-link>
        </div>
      </aside>

      <main class="panel-central">
        <router-view />
      </main>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useAuthStore } from "../stores/authStore.js";
import { useToast } from "vue-toastification";
import { empresa } from "../config/empresa.js";

const ROL = {
  admin: "Administrador",
  jefe_obra: "Jefe de obra",
  control_gestion: "Control de gestión (solo mira)",
  compras: "Compras",
};

export default {
  name: "DashboardView",
  setup() {
    return { authStore: useAuthStore(), toast: useToast(), empresa, ROL };
  },
  data() {
    return { obras: [], cargandoObras: true, sidebarOpen: false, obraActiva: null };
  },
  computed: {
    botones() {
      const a = this.authStore;
      return [
        { texto: "Notas de pedido", icono: "fa-clipboard-list", ruta: "NotasPedido", clase: "btn-notas", ver: a.canAccessNotas,
          tambien: ["NotasPedidoObra", "NotaPedidoDetalle", "NotaPedidoDetalleObra", "EditarNotaPedido", "EditarNotaPedidoObra", "PedidosNota", "PedidosNotaObra"] },
        { texto: "Nueva nota", icono: "fa-plus", ruta: "NuevaNotaPedido", clase: "btn-create-obra", ver: a.canCreateNota, tambien: ["NuevaNotaPedidoObra"] },
        { texto: a.isCompras || a.isAdmin ? "Compras: autorizar y comparar" : "Cuadros comparativos", icono: "fa-table-columns", ruta: "CuadrosComparativos", clase: "btn-cheques", ver: a.canVerCuadros, tambien: ["CuadrosComparativosObra", "CuadroComparativo", "CuadroComparativoObra"] },
        { texto: "Obras", icono: "fa-hard-hat", ruta: "Obras", clase: "btn-ingresos", ver: a.canManageObras },
        { texto: "Proveedores", icono: "fa-truck", ruta: "Proveedores", clase: "btn-proveedores", ver: a.canViewProveedores },
        { texto: "Glosario", icono: "fa-book", ruta: "Glosario", clase: "btn-info", ver: a.canManageGlosario },
        { texto: "Rubros", icono: "fa-tags", ruta: "Rubros", clase: "btn-admin", ver: a.canVerRubros },
        { texto: "Usuarios", icono: "fa-users", ruta: "CrearUsuario", clase: "btn-user", ver: a.isAdmin },
      ].filter((b) => b.ver);
    },
  },
  watch: {
    "$route.params.obraId": {
      immediate: true,
      handler(id) { this.obraActiva = id ? Number(id) : null; },
    },
  },
  methods: {
    hrefDe(nombre) {
      try { return this.$router.resolve({ name: nombre }).href; } catch { return "#"; }
    },
    esActual(b) {
      return this.$route.name === b.ruta || (b.tambien || []).includes(this.$route.name);
    },
    // Clic común: se navega acá. Con Ctrl, Mayúsculas o la ruedita, otra pestaña.
    clicEnBoton(e, nombre) {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      this.sidebarOpen = false;
      this.$router.push({ name: nombre });
    },
    // Compras mira los cuadros comparativos de la obra; los demás, sus notas.
    rutaDeObra() {
      return this.authStore.isCompras ? "CuadrosComparativosObra" : "NotasPedidoObra";
    },
    hrefObra(id) {
      try { return this.$router.resolve({ name: this.rutaDeObra(), params: { obraId: id } }).href; } catch { return "#"; }
    },
    clicEnObra(e) {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) { e.stopPropagation(); return; }
      e.preventDefault();
    },
    seleccionarObra(id) {
      this.obraActiva = Number(id);
      this.sidebarOpen = false;
      this.$router.push({ name: this.rutaDeObra(), params: { obraId: id } });
    },
    async cargarObras() {
      try {
        const { data } = await api.get("/obras");
        this.obras = data || [];
      } catch {
        this.obras = [];
      } finally {
        this.cargandoObras = false;
      }
    },
  },
  mounted() {
    this.cargarObras();
    // La pantalla de Obras avisa cuando da de alta, cierra o corrige una.
    window.addEventListener("obras-cambiaron", this.cargarObras);
  },
  beforeUnmount() {
    window.removeEventListener("obras-cambiaron", this.cargarObras);
  },
};
</script>

<!-- La hoja de estilos de todas las pantallas, la misma que en Costos (sin scoped
     a propósito: es la de todo el sistema). -->
<style src="../assets/css/Dashboard.css"></style>

<style scoped>
.rol { margin: 0; font-size: 0.78rem; color: var(--color-text-muted); }
.mi-clave { font-size: 0.8rem; color: var(--color-accent); text-decoration: none; margin: 2px 0 6px; }
.mi-clave:hover { text-decoration: underline; }
.menus a.btn-action { text-decoration: none; }
.sin-obras { color: var(--color-text-muted); font-size: 0.85rem; text-align: center; margin-top: 20px; }
.pie-obras { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--color-surface-2); display: grid; gap: 8px; text-align: center; }
.nueva-obra { text-decoration: none; display: inline-block; justify-self: center; padding: 6px 12px; }
</style>
