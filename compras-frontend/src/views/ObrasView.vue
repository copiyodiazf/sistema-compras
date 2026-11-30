<template>
  <div class="obras">
    <div class="card">
      <div class="card-title">🏗 Obras</div>
      <p class="explica">
        Las obras de Compras son de Compras: se dan de alta acá, sin depender del
        Sistema de Costos. Una obra cerrada deja de ofrecerse para notas nuevas;
        sus notas quedan.
      </p>

      <!-- Alta -->
      <form class="alta" @submit.prevent="crear">
        <input ref="nombre" v-model="nueva" type="text" maxlength="200" placeholder="Nombre de la obra nueva" />
        <button type="submit" class="btn-action btn-create-obra" :disabled="guardando || nueva.trim().length < 2">
          <i class="fas fa-plus"></i> Dar de alta
        </button>
      </form>

      <div class="filtros">
        <input v-model="buscar" type="search" placeholder="Buscar por nombre" />
        <label><input type="checkbox" v-model="verCerradas" /> Ver también las cerradas</label>
      </div>

      <p v-if="cargando" class="vacio">Cargando…</p>
      <p v-else-if="!filtradas.length" class="vacio">
        {{ obras.length ? "Ninguna obra coincide." : "Todavía no hay obras: dá de alta la primera." }}
      </p>
      <table v-else class="tabla-gastos">
        <thead>
          <tr><th>Obra</th><th>Estado</th><th>Notas de pedido</th><th>Acciones</th></tr>
        </thead>
        <tbody>
          <tr v-for="o in filtradas" :key="o.id" :class="{ cerrada: !o.activa }">
            <td>
              <input v-if="editando === o.id" v-model="nombreEditado" class="editar" maxlength="200"
                     @keyup.enter="guardarNombre(o)" @keyup.esc="editando = null" />
              <template v-else>{{ o.nombre }}</template>
            </td>
            <td><span :class="['badge', o.activa ? 'badge-green' : 'badge-gray']">{{ o.activa ? "Abierta" : "Cerrada" }}</span></td>
            <td>{{ o.notas || "—" }}</td>
            <td class="acciones">
              <template v-if="editando === o.id">
                <button class="btn-sm btn-edit" :disabled="guardando" @click="guardarNombre(o)">Guardar</button>
                <button class="btn-sm" @click="editando = null">Cancelar</button>
              </template>
              <template v-else>
                <button class="btn-sm btn-edit" :disabled="guardando" @click="empezarEdicion(o)">Corregir nombre</button>
                <button class="btn-sm" :disabled="guardando" @click="cambiarEstado(o)">{{ o.activa ? "Cerrar" : "Reabrir" }}</button>
                <button v-if="authStore.isAdmin && !o.notas" class="btn-sm btn-delete" :disabled="guardando" @click="borrar(o)"
                        title="Solo una obra sin notas de pedido (cargada por error)">Borrar</button>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";

// Avisa al panel lateral (DashboardView) que la lista de obras cambió.
const avisarCambio = () => window.dispatchEvent(new Event("obras-cambiaron"));

export default {
  name: "ObrasView",
  setup() { return { toast: useToast(), authStore: useAuthStore() }; },
  data() {
    return { obras: [], cargando: true, guardando: false, nueva: "", buscar: "", verCerradas: false, editando: null, nombreEditado: "" };
  },
  computed: {
    filtradas() {
      const q = this.buscar.trim().toLowerCase();
      return this.obras.filter((o) => (this.verCerradas || o.activa) && (!q || o.nombre.toLowerCase().includes(q)));
    },
  },
  mounted() {
    this.traer();
    if (this.$route.query.alta) this.$nextTick(() => this.$refs.nombre?.focus());
  },
  methods: {
    async traer() {
      try {
        const { data } = await api.get("/obras?todas=1");
        this.obras = data || [];
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudieron traer las obras.");
      } finally {
        this.cargando = false;
      }
    },
    async crear() {
      this.guardando = true;
      try {
        const { data } = await api.post("/obras", { nombre: this.nueva });
        this.toast.success(`"${data.nombre}" dada de alta.`);
        this.nueva = "";
        await this.traer();
        avisarCambio();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo dar de alta la obra.");
      } finally {
        this.guardando = false;
      }
    },
    empezarEdicion(o) {
      this.editando = o.id;
      this.nombreEditado = o.nombre;
    },
    async guardarNombre(o) {
      this.guardando = true;
      try {
        await api.put(`/obras/${o.id}`, { nombre: this.nombreEditado });
        this.toast.success("Nombre corregido.");
        this.editando = null;
        await this.traer();
        avisarCambio();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo guardar.");
      } finally {
        this.guardando = false;
      }
    },
    async cambiarEstado(o) {
      if (o.activa && !confirm(`¿Cerrar "${o.nombre}"? Deja de ofrecerse para notas de pedido nuevas (se puede reabrir).`)) return;
      this.guardando = true;
      try {
        await api.put(`/obras/${o.id}`, { activa: !o.activa });
        this.toast.success(o.activa ? `"${o.nombre}" cerrada.` : `"${o.nombre}" reabierta.`);
        await this.traer();
        avisarCambio();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo cambiar.");
      } finally {
        this.guardando = false;
      }
    },
    async borrar(o) {
      if (!confirm(`¿Borrar "${o.nombre}"? Es para una obra cargada por error: no tiene notas de pedido.`)) return;
      this.guardando = true;
      try {
        const { data } = await api.delete(`/obras/${o.id}`);
        this.toast.success(data.message || "Borrada.");
        await this.traer();
        avisarCambio();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo borrar.");
      } finally {
        this.guardando = false;
      }
    },
  },
};
</script>

<style scoped>
.explica { color: var(--color-text-muted); font-size: 0.9rem; margin: 0 0 14px; }
.alta { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 16px; }
.alta input { flex: 1; min-width: 220px; padding: 9px 12px; border: 1.5px solid var(--color-surface-2); border-radius: 8px; font: inherit; }
.filtros { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; margin-bottom: 12px; }
.filtros input[type="search"] { padding: 7px 10px; border: 1.5px solid var(--color-surface-2); border-radius: 8px; font: inherit; min-width: 220px; }
.filtros label { font-size: 0.88rem; color: var(--color-text-muted); display: flex; gap: 6px; align-items: center; }
.vacio { color: var(--color-text-muted); text-align: center; margin: 20px 0; }
.editar { width: 100%; padding: 6px 8px; border: 1.5px solid var(--color-accent); border-radius: 6px; font: inherit; }
.acciones { display: flex; gap: 6px; flex-wrap: wrap; }
tr.cerrada td { color: var(--color-text-muted); }
</style>
