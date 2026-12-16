<template>
  <div>
    <div class="card">
      <div class="card-title" style="display:flex; justify-content:space-between; align-items:center;">
        <span>🚚 Proveedores</span>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button v-if="authStore.canManageProveedores" class="btn-action btn-proveedores" @click="abrirModal(null)">
            <i class="fas fa-plus"></i> Nuevo Proveedor
          </button>
        </div>
      </div>
      <p class="ayuda-prov">
        Los proveedores de Compras: con su rubro y sus teléfonos de WhatsApp, a cada uno le llega
        la solicitud de cotización de los materiales de su rubro cuando se aprueba una nota. El pedido sale
        al teléfono <strong>principal</strong> y la respuesta se reconoce venga de cualquiera de sus teléfonos.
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
              <span v-else style="color:var(--color-text-muted);" title="Sin CUIT no se cruza contra ARCA">sin CUIT</span>
            </td>
            <td>
              <template v-if="(p.contactos || []).length">
                {{ p.contactos[0].telefono }}<small v-if="p.contactos[0].nombre" class="tel-nombre"> ({{ p.contactos[0].nombre }})</small>
                <small v-if="p.contactos.length > 1" class="tel-mas" :title="p.contactos.slice(1).map((c) => (c.nombre ? c.nombre + ': ' : '') + c.telefono).join('\n')">
                  + {{ p.contactos.length - 1 }} más
                </small>
              </template>
              <template v-else>—</template>
            </td>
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
              Con CUIT el proveedor se cruza contra ARCA y no se carga dos veces.
            </small>
          </div>
          <!-- Varios teléfonos por proveedor (José, 15/12/2026): el pedido sale
               al principal; la respuesta se reconoce de cualquiera. -->
          <div class="form-group">
            <label>Teléfonos de WhatsApp</label>
            <div v-for="(c, i) in form.contactos" :key="i" class="tel-fila">
              <label class="tel-principal" title="A este le sale el pedido de cotización">
                <input type="radio" name="principal" :checked="c.principal" @change="hacerPrincipal(i)" /> principal
              </label>
              <input type="text" v-model="c.nombre" placeholder="Quién (ej: Gimena)" class="tel-quien" />
              <input type="text" v-model="c.telefono" placeholder="Ej: 385 412-3456" class="tel-numero" />
              <button type="button" class="tel-quitar" title="Sacar este teléfono" @click="quitarTelefono(i)">✕</button>
            </div>
            <button type="button" class="tel-agregar" @click="agregarTelefono">+ Agregar teléfono</button>
            <small style="color:var(--color-text-muted); display:block;">
              El pedido de cotización sale al principal. Si contesta desde otro de estos teléfonos, el sistema igual sabe que es este proveedor.
            </small>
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
      form: { nombre: "", cuit: "", contactos: [], email: "", rubros: [] },
      buscar: "",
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
            contactos: (proveedor.contactos || []).map((c) => ({ nombre: c.nombre || "", telefono: c.telefono, principal: !!c.principal })),
            email: proveedor.email || "",
            rubros: (proveedor.proveedorRubros || []).map((pr) => pr.rubro_id),
          }
        : { nombre: "", cuit: "", contactos: [], email: "", rubros: [] };
      if (!this.form.contactos.length) this.agregarTelefono();
      this.modalOpen = true;
    },
    cerrarModal() { this.modalOpen = false; },
    agregarTelefono() {
      this.form.contactos.push({ nombre: "", telefono: "", principal: !this.form.contactos.some((c) => c.principal) });
    },
    quitarTelefono(i) {
      const [c] = this.form.contactos.splice(i, 1);
      if (c?.principal && this.form.contactos.length) this.form.contactos[0].principal = true;
    },
    hacerPrincipal(i) { this.form.contactos.forEach((c, j) => { c.principal = j === i; }); },
    async guardar() {
      if (!this.form.nombre.trim()) {
        this.toast.warning("El nombre es requerido.");
        return;
      }
      if (this.form.cuit && !cuitValido(this.form.cuit)) {
        this.toast.warning("El CUIT no es válido: revisá los 11 números (el último es un dígito verificador).");
        return;
      }
      // Cada número lo revisa el servidor (que sea un WhatsApp y que no sea de otro proveedor).
      const contactos = this.form.contactos.filter((c) => String(c.telefono || "").trim());
      if (contactos.some((c) => String(c.telefono).replace(/\D/g, "").length < 10)) {
        this.toast.warning("Cada teléfono va con la característica: al menos 10 números (ej: 385 412-3456).");
        return;
      }
      this.loading = true;
      try {
        const datos = { ...this.form, contactos };
        if (this.editingId) {
          await api.put(`/proveedores/${this.editingId}`, datos);
          this.toast.success("Proveedor actualizado.");
        } else {
          await api.post("/proveedores", datos);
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
.tel-fila { display: flex; gap: 6px; align-items: center; margin-bottom: 6px; flex-wrap: wrap; }
.tel-principal { display: inline-flex; gap: 4px; align-items: center; font-size: 0.8rem; color: var(--color-text-muted); cursor: pointer; white-space: nowrap; }
.tel-principal input { width: auto; }
.tel-quien { flex: 1 1 110px; min-width: 0; }
.tel-numero { flex: 1 1 150px; min-width: 0; }
.tel-quitar { border: none; background: #fee2e2; color: #b91c1c; border-radius: 6px; padding: 5px 9px; cursor: pointer; }
.tel-agregar { border: none; background: none; color: var(--color-accent); cursor: pointer; font-size: 0.85rem; padding: 2px 0 6px; }
.tel-nombre { color: var(--color-text-muted); }
.tel-mas { display: block; color: var(--color-accent); font-size: 0.76rem; cursor: help; }
.rubros-list {
  font-size: 0.82rem;
  color: var(--color-text-muted);
}
</style>
