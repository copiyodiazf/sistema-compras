<template>
  <div>
    <div class="card">
      <div class="card-title" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <span>📚 Glosario de Materiales</span>
        <div style="display:flex; gap:10px; flex-wrap:wrap;">
          <button v-if="authStore.isAdmin" class="btn-action btn-info" @click="cargarMasivo" :disabled="loadingMasivo">
            <span v-if="loadingMasivo"><i class="fas fa-spinner fa-spin"></i> Cargando...</span>
            <span v-else><i class="fas fa-database"></i> Carga Masiva</span>
          </button>
          <button class="btn-action btn-create-obra" @click="abrirModal(null)">
            <i class="fas fa-plus"></i> Nuevo Ítem
          </button>
        </div>
      </div>

      <!-- Filtros -->
      <div style="display:flex; gap:12px; flex-wrap:wrap; margin-bottom:16px;">
        <div class="form-group" style="flex:2; min-width:200px; margin:0;">
          <label>Buscar</label>
          <input type="text" v-model="busqueda" placeholder="Nombre del material..." />
        </div>
        <div class="form-group" style="flex:1; min-width:160px; margin:0;">
          <label>Rubro</label>
          <select v-model="filtroRubro">
            <option value="">Todos los rubros</option>
            <option v-for="r in rubrosUnicos" :key="r" :value="r">{{ r }}</option>
          </select>
        </div>
        <div class="form-group" style="flex:1; min-width:130px; margin:0;">
          <label>Estado</label>
          <select v-model="filtroActivo">
            <option value="">Todos</option>
            <option value="true">Activos</option>
            <option value="false">Inactivos</option>
          </select>
        </div>
      </div>

      <!-- Contador -->
      <p style="font-size:0.85rem; color:var(--color-text-muted); margin-bottom:10px;">
        {{ itemsFiltrados.length }} ítem{{ itemsFiltrados.length !== 1 ? 's' : '' }} encontrados
      </p>

      <table class="tabla-gastos" v-if="itemsFiltrados.length">
        <thead>
          <tr>
            <th>Nombre</th>
            <th>Rubro</th>
            <th>Unidad</th>
            <th>Estado</th>
            <th v-if="authStore.isAdmin">Acciones</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in itemsFiltrados" :key="item.id" :style="!item.activo ? 'opacity:0.55' : ''">
            <td>{{ item.nombre }}</td>
            <td><span class="badge badge-gray">{{ item.rubro?.nombre || '—' }}</span></td>
            <td><code style="background:var(--color-surface-2); padding:2px 8px; border-radius:5px; font-size:0.82rem;">{{ item.unidad }}</code></td>
            <td>
              <span :class="['badge', item.activo ? 'badge-green' : 'badge-gray']">
                {{ item.activo ? 'Activo' : 'Inactivo' }}
              </span>
            </td>
            <td v-if="authStore.isAdmin" style="display:flex; gap:6px; flex-wrap:wrap;">
              <button class="btn-sm btn-edit" @click="abrirModal(item)">Editar</button>
              <button class="btn-sm" :class="item.activo ? 'btn-delete' : 'btn-ok'"
                @click="toggleActivo(item)" style="font-size:0.78rem;">
                {{ item.activo ? 'Desactivar' : 'Activar' }}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-else style="color:var(--color-text-muted); text-align:center; padding:32px;">
        No hay ítems. Usá <strong>Carga Masiva</strong> para cargar la lista predefinida de materiales.
      </p>
    </div>

    <!-- Modal crear/editar -->
    <div v-if="modalOpen" class="modal-backdrop" @click.self="cerrarModal">
      <div class="modal-box" style="max-width:460px;">
        <div class="modal-header">
          <span>{{ editingId ? 'Editar Ítem' : 'Nuevo Ítem del Glosario' }}</span>
          <button class="modal-close" @click="cerrarModal">✕</button>
        </div>
        <div class="modal-body">
          <div class="form-group">
            <label>Nombre *</label>
            <input type="text" v-model="form.nombre" placeholder="Ej: Cemento Portland CPN40" />
          </div>
          <div class="form-group">
            <label>Unidad de medida *</label>
            <div style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:6px;">
              <button v-for="u in unidadesComunes" :key="u" type="button"
                @click="form.unidad = u"
                :class="['badge', form.unidad === u ? 'badge-green' : 'badge-gray']"
                style="cursor:pointer; border:none; padding:4px 12px;">
                {{ u }}
              </button>
            </div>
            <input type="text" v-model="form.unidad" placeholder="kg, m2, m3, ml, un, lt, cja..." />
          </div>
          <div class="form-group">
            <label>Rubro *</label>
            <select v-model="form.rubro_id">
              <option value="">Seleccioná un rubro</option>
              <option v-for="r in rubros" :key="r.id" :value="r.id">{{ r.nombre }}</option>
            </select>
          </div>
          <div class="form-group" v-if="editingId">
            <label style="display:flex; align-items:center; gap:8px; cursor:pointer;">
              <input type="checkbox" v-model="form.activo" />
              Activo
            </label>
          </div>
          <div style="display:flex; gap:10px; margin-top:16px;">
            <button class="btn-action btn-create-obra" @click="guardar" :disabled="loading" style="flex:1;">
              <span v-if="loading"><i class="fas fa-spinner fa-spin"></i></span>
              <span v-else>{{ editingId ? 'Guardar cambios' : 'Crear' }}</span>
            </button>
            <button class="btn-action" style="background:#6b7280;" @click="cerrarModal">Cancelar</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";

export default {
  name: "GlosarioView",
  setup() {
    return { toast: useToast(), authStore: useAuthStore() };
  },
  data() {
    return {
      items: [],
      rubros: [],
      loading: false,
      loadingMasivo: false,
      modalOpen: false,
      editingId: null,
      busqueda: "",
      filtroRubro: "",
      filtroActivo: "true",
      form: { nombre: "", unidad: "", rubro_id: "", activo: true },
      unidadesComunes: ["kg", "m2", "m3", "ml", "un", "lt", "cja", "tn", "gl"],
    };
  },
  computed: {
    rubrosUnicos() {
      const set = new Set(this.items.map(i => i.rubro?.nombre).filter(Boolean));
      return [...set].sort();
    },
    itemsFiltrados() {
      return this.items.filter(item => {
        const matchBusqueda = !this.busqueda.trim() ||
          item.nombre.toLowerCase().includes(this.busqueda.trim().toLowerCase());
        const matchRubro = !this.filtroRubro || item.rubro?.nombre === this.filtroRubro;
        const matchActivo = this.filtroActivo === "" ||
          String(item.activo) === this.filtroActivo;
        return matchBusqueda && matchRubro && matchActivo;
      });
    },
  },
  methods: {
    async cargarDatos() {
      try {
        const [itemsRes, rubrosRes] = await Promise.all([
          api.get("/glosario"),
          api.get("/rubros/activos"),
        ]);
        this.items = itemsRes.data || [];
        this.rubros = rubrosRes.data || [];
      } catch { this.toast.error("Error al cargar glosario."); }
    },
    async cargarMasivo() {
      if (!confirm("¿Cargar la lista predefinida de ~200 materiales de construcción argentinos?\n\nLos ítems ya existentes serán omitidos.")) return;
      this.loadingMasivo = true;
      try {
        const res = await api.post("/glosario/cargar-masivo");
        this.toast.success(res.data.message || "Carga masiva completada.");
        await this.cargarDatos();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error en carga masiva.");
      } finally { this.loadingMasivo = false; }
    },
    abrirModal(item = null) {
      this.editingId = item ? item.id : null;
      this.form = item
        ? { nombre: item.nombre, unidad: item.unidad, rubro_id: item.rubro_id, activo: item.activo }
        : { nombre: "", unidad: "", rubro_id: "", activo: true };
      this.modalOpen = true;
    },
    cerrarModal() { this.modalOpen = false; },
    async guardar() {
      if (!this.form.nombre.trim()) { this.toast.warning("El nombre es requerido."); return; }
      if (!this.form.unidad.trim()) { this.toast.warning("La unidad es requerida."); return; }
      if (!this.form.rubro_id) { this.toast.warning("El rubro es requerido."); return; }
      this.loading = true;
      try {
        if (this.editingId) {
          await api.put(`/glosario/${this.editingId}`, this.form);
          this.toast.success("Ítem actualizado.");
        } else {
          await api.post("/glosario", this.form);
          this.toast.success("Ítem creado.");
        }
        await this.cargarDatos();
        this.cerrarModal();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al guardar.");
      } finally { this.loading = false; }
    },
    async toggleActivo(item) {
      if (item.activo && !confirm(`¿Desactivar "${item.nombre}"?`)) return;
      try {
        if (item.activo) {
          await api.delete(`/glosario/${item.id}`);
          this.toast.info("Ítem desactivado.");
        } else {
          await api.put(`/glosario/${item.id}`, { activo: true });
          this.toast.success("Ítem activado.");
        }
        await this.cargarDatos();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al cambiar estado.");
      }
    },
  },
  mounted() { this.cargarDatos(); },
};
</script>

<style scoped>
.btn-ok { background: rgba(21,128,61,0.12); color: #15803d; }
</style>
