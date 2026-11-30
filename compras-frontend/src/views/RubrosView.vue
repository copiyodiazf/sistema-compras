<template>
  <div>
    <div class="card">
      <div class="card-title" style="display:flex; justify-content:space-between; align-items:center;">
        <span>🏷️ Rubros de Materiales</span>
        <button class="btn-action btn-create-obra" @click="abrirModal(null)">
          <i class="fas fa-plus"></i> Nuevo Rubro
        </button>
      </div>

      <table class="tabla-gastos" v-if="rubros.length">
        <thead>
          <tr>
            <th>Nombre</th>
            <th>Estado</th>
            <th>Acciones</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in rubros" :key="r.id">
            <td>{{ r.nombre }}</td>
            <td>
              <span :class="['badge', r.activo ? 'badge-green' : 'badge-gray']">
                {{ r.activo ? 'Activo' : 'Inactivo' }}
              </span>
            </td>
            <td style="display:flex; gap:8px; flex-wrap:wrap;">
              <button class="btn-sm btn-edit" @click="abrirModal(r)">Editar</button>
              <button class="btn-sm" :class="r.activo ? 'btn-delete' : 'btn-action'"
                @click="toggleActivo(r)" style="font-size:0.78rem;">
                {{ r.activo ? 'Desactivar' : 'Activar' }}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-else style="color:var(--color-text-muted); text-align:center; padding:24px;">
        No hay rubros registrados.
      </p>
    </div>

    <!-- Modal -->
    <div v-if="modalOpen" class="modal-backdrop" @click.self="cerrarModal">
      <div class="modal-box" style="max-width:400px;">
        <div class="modal-header">
          <span>{{ editingId ? 'Editar Rubro' : 'Nuevo Rubro' }}</span>
          <button class="modal-close" @click="cerrarModal">✕</button>
        </div>
        <div class="modal-body">
          <div class="form-group">
            <label>Nombre *</label>
            <input type="text" v-model="form.nombre" placeholder="Ej: Ferretería General" />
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

export default {
  name: "RubrosView",
  setup() { return { toast: useToast() }; },
  data() {
    return {
      rubros: [],
      loading: false,
      modalOpen: false,
      editingId: null,
      form: { nombre: "", activo: true },
    };
  },
  methods: {
    async cargarRubros() {
      try {
        const res = await api.get("/rubros");
        this.rubros = res.data || [];
      } catch { this.toast.error("Error al cargar rubros"); }
    },
    abrirModal(rubro = null) {
      this.editingId = rubro ? rubro.id : null;
      this.form = rubro
        ? { nombre: rubro.nombre, activo: rubro.activo }
        : { nombre: "", activo: true };
      this.modalOpen = true;
    },
    cerrarModal() { this.modalOpen = false; },
    async guardar() {
      if (!this.form.nombre.trim()) {
        this.toast.warning("El nombre es requerido.");
        return;
      }
      this.loading = true;
      try {
        if (this.editingId) {
          await api.put(`/rubros/${this.editingId}`, this.form);
          this.toast.success("Rubro actualizado.");
        } else {
          await api.post("/rubros", this.form);
          this.toast.success("Rubro creado.");
        }
        await this.cargarRubros();
        this.cerrarModal();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al guardar rubro.");
      } finally { this.loading = false; }
    },
    async toggleActivo(rubro) {
      if (rubro.activo && !confirm(`¿Desactivar el rubro "${rubro.nombre}"? Los proveedores asociados ya no lo verán disponible.`)) return;
      try {
        if (rubro.activo) {
          await api.delete(`/rubros/${rubro.id}`);
          this.toast.info("Rubro desactivado.");
        } else {
          await api.put(`/rubros/${rubro.id}`, { activo: true });
          this.toast.success("Rubro activado.");
        }
        await this.cargarRubros();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al cambiar estado.");
      }
    },
  },
  mounted() { this.cargarRubros(); },
};
</script>
