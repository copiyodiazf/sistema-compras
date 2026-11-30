<template>
  <div>
    <div class="card">
      <div class="card-title" style="display:flex; justify-content:space-between; align-items:center;">
        <span>🚚 Proveedores</span>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button v-if="authStore.canManageProveedores" class="btn-action" style="background:#6b7280;"
                  @click="sincronizar" :disabled="sincronizando"
                  title="Trae los proveedores que cargó la otra empresa del grupo">
            <i :class="['fas', sincronizando ? 'fa-spinner fa-spin' : 'fa-rotate']"></i> Traer de la otra empresa
          </button>
          <button v-if="authStore.canManageProveedores" class="btn-action btn-proveedores" @click="abrirModal(null)">
            <i class="fas fa-plus"></i> Nuevo Proveedor
          </button>
        </div>
      </div>
      <p class="ayuda-prov">
        Es el mismo listado en MDF y en Falube: los proveedores con CUIT se comparten entre las dos.
        También se suma solo cualquier proveedor nuevo que se cargue en un gasto con su CUIT.
      </p>
      <input v-if="proveedores.length" type="text" v-model="buscar" class="buscar-prov"
             placeholder="Buscar por nombre o CUIT…" />

      <table class="tabla-gastos" v-if="proveedores.length">
        <thead>
          <tr>
            <th>Nombre</th>
            <th>CUIT</th>
            <th>Teléfono (WA)</th>
            <th>Email</th>
            <th>Rubros</th>
            <th>Estado</th>
            <th v-if="authStore.canManageProveedores">Acciones</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="p in filtrados" :key="p.id">
            <td>{{ p.nombre }}</td>
            <td>
              <span v-if="p.cuit" style="font-variant-numeric: tabular-nums;">{{ formatoCuit(p.cuit) }}</span>
              <span v-else style="color:var(--color-text-muted);" title="Sin CUIT no se comparte con la otra empresa">sin CUIT</span>
            </td>
            <td>{{ p.telefono || '—' }}</td>
            <td>{{ p.email || '—' }}</td>
            <td>
              <span v-if="getRubros(p).length" class="rubros-list">
                {{ getRubros(p).join(', ') }}
              </span>
              <span v-else style="color:var(--color-text-muted);">Sin rubros</span>
            </td>
            <td>
              <span :class="['badge', p.activo ? 'badge-green' : 'badge-gray']">
                {{ p.activo ? 'Activo' : 'Inactivo' }}
              </span>
            </td>
            <td v-if="authStore.canManageProveedores" style="display:flex; gap:8px; flex-wrap:wrap;">
              <button class="btn-sm btn-edit" @click="abrirModal(p)">Editar</button>
              <button v-if="authStore.isAdmin" class="btn-sm btn-delete" @click="desactivar(p)" style="font-size:0.78rem;">
                {{ p.activo ? 'Desactivar' : 'Activar' }}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-else style="color:var(--color-text-muted); text-align:center; padding:24px;">
        No hay proveedores registrados.
      </p>
    </div>

    <!-- Modal crear/editar -->
    <div v-if="modalOpen" class="modal-backdrop" @click.self="cerrarModal">
      <div class="modal-box" style="max-width:520px;">
        <div class="modal-header">
          <span>{{ editingId ? 'Editar Proveedor' : 'Nuevo Proveedor' }}</span>
          <button class="modal-close" @click="cerrarModal">✕</button>
        </div>
        <div class="modal-body">
          <div class="form-group">
            <label>Nombre *</label>
            <input type="text" v-model="form.nombre" placeholder="Razón social o nombre" />
          </div>
          <div class="form-group">
            <label>CUIT</label>
            <input type="text" v-model="form.cuit" placeholder="20-12345678-9" />
            <small style="color:var(--color-text-muted);">
              Con CUIT el proveedor se comparte con la otra empresa y se cruza contra ARCA.
            </small>
          </div>
          <div class="form-group">
            <label>Teléfono WhatsApp</label>
            <input type="text" v-model="form.telefono" placeholder="Ej: 5491112345678" />
          </div>
          <div class="form-group">
            <label>Email</label>
            <input type="email" v-model="form.email" placeholder="proveedor@empresa.com" />
          </div>
          <div class="form-group">
            <label>Rubros que provee</label>
            <div class="rubros-checkboxes">
              <label v-for="r in rubros" :key="r.id" class="rubro-check">
                <input type="checkbox" :value="r.id" v-model="form.rubros" />
                {{ r.nombre }}
              </label>
            </div>
          </div>
          <div style="display:flex; gap:10px; margin-top:16px;">
            <button class="btn-action btn-proveedores" @click="guardar" :disabled="loading" style="flex:1;">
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
import { formatoCuit, cuitValido, olvidarProveedores } from "../utils/proveedores.js";

export default {
  name: "ProveedoresView",
  setup() {
    return { toast: useToast(), authStore: useAuthStore() };
  },
  data() {
    return {
      proveedores: [],
      rubros: [],
      loading: false,
      modalOpen: false,
      editingId: null,
      form: { nombre: "", cuit: "", telefono: "", email: "", rubros: [] },
      buscar: "",
      sincronizando: false,
    };
  },
  computed: {
    filtrados() {
      const q = this.buscar.trim().toLowerCase();
      if (!q) return this.proveedores;
      const d = q.replace(/\D/g, "");
      return this.proveedores.filter((p) =>
        String(p.nombre || "").toLowerCase().includes(q) || (d.length >= 3 && String(p.cuit || "").includes(d)));
    },
  },
  methods: {
    formatoCuit,
    async sincronizar() {
      this.sincronizando = true;
      try {
        const { data } = await api.post("/proveedores/sincronizar");
        const n = (data.nuevos || 0) + (data.actualizados || 0);
        this.toast.success(n
          ? `De la otra empresa: ${data.nuevos || 0} nuevo(s), ${data.actualizados || 0} actualizado(s).`
          : "Ya estaba todo al día con la otra empresa.");
        olvidarProveedores();
        await this.cargarDatos();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo traer los proveedores de la otra empresa.");
      } finally { this.sincronizando = false; }
    },
    getRubros(p) {
      return (p.proveedorRubros || []).map((pr) => pr.rubro?.nombre).filter(Boolean);
    },
    async cargarDatos() {
      try {
        const [provRes, rubRes] = await Promise.all([
          api.get("/proveedores"),
          api.get("/rubros/activos"),
        ]);
        this.proveedores = provRes.data || [];
        this.rubros = rubRes.data || [];
      } catch { this.toast.error("Error al cargar datos."); }
    },
    abrirModal(proveedor = null) {
      this.editingId = proveedor ? proveedor.id : null;
      this.form = proveedor
        ? {
            nombre: proveedor.nombre,
            cuit: proveedor.cuit ? formatoCuit(proveedor.cuit) : "",
            telefono: proveedor.telefono || "",
            email: proveedor.email || "",
            rubros: (proveedor.proveedorRubros || []).map((pr) => pr.rubro_id),
          }
        : { nombre: "", cuit: "", telefono: "", email: "", rubros: [] };
      this.modalOpen = true;
    },
    cerrarModal() { this.modalOpen = false; },
    async guardar() {
      if (!this.form.nombre.trim()) {
        this.toast.warning("El nombre es requerido.");
        return;
      }
      if (this.form.cuit && !cuitValido(this.form.cuit)) {
        this.toast.warning("El CUIT no es válido: revisá los 11 números (el último es un dígito verificador).");
        return;
      }
      if (this.form.telefono && !/^549\d{10}$/.test(this.form.telefono)) {
        this.toast.warning("El teléfono debe tener formato internacional: 549 + 10 dígitos (ej: 5493851234567).");
        return;
      }
      this.loading = true;
      try {
        if (this.editingId) {
          await api.put(`/proveedores/${this.editingId}`, this.form);
          this.toast.success("Proveedor actualizado.");
        } else {
          await api.post("/proveedores", this.form);
          this.toast.success("Proveedor creado.");
        }
        olvidarProveedores();
        await this.cargarDatos();
        this.cerrarModal();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al guardar.");
      } finally { this.loading = false; }
    },
    async desactivar(p) {
      try {
        if (p.activo) {
          await api.delete(`/proveedores/${p.id}`);
          this.toast.info("Proveedor desactivado.");
        } else {
          await api.put(`/proveedores/${p.id}`, { activo: true });
          this.toast.success("Proveedor activado.");
        }
        await this.cargarDatos();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error.");
      }
    },
  },
  mounted() { this.cargarDatos(); },
};
</script>

<style scoped>
.ayuda-prov { font-size: .84rem; color: var(--color-text-muted); margin: 4px 0 10px; line-height: 1.5; }
.buscar-prov { width: 100%; max-width: 360px; padding: 7px 10px; border: 1px solid #cbd5e1;
  border-radius: 6px; margin-bottom: 10px; }
.rubros-checkboxes {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  padding: 10px;
  background: var(--color-surface-2);
  border-radius: 8px;
}
.rubro-check {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.9rem;
  cursor: pointer;
  white-space: nowrap;
}
.rubros-list {
  font-size: 0.82rem;
  color: var(--color-text-muted);
}
</style>
