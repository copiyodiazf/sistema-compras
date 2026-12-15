<template>
  <div>
    <div class="card">
      <div class="card-title" style="display:flex; justify-content:space-between; align-items:center;">
        <span>🏷️ Rubros de Materiales</span>
        <button v-if="authStore.isAdmin" class="btn-action btn-create-obra" @click="abrirModal(null)">
          <i class="fas fa-plus"></i> Nuevo Rubro
        </button>
      </div>
      <!-- Los proveedores por defecto (José, 15/12/2026): a cada subnota de un
           rubro se le proponen de entrada 5 proveedores, los que se eligen acá. -->
      <p class="ayuda">
        Cuando llega una nota de pedido, el sistema la divide en subnotas por rubro y a cada una le propone
        <strong>{{ porSubnota }} proveedores</strong> para pedirles cotización: los <strong>por defecto</strong> del rubro,
        en el orden que elijas acá. Si son menos de {{ porSubnota }}, completa con otros del rubro. En la vista previa de
        cada nota podés sacar o agregar los que quieras antes de mandar los pedidos.
      </p>

      <table class="tabla-gastos" v-if="rubros.length">
        <thead>
          <tr>
            <th>Nombre</th>
            <th>Proveedores por defecto</th>
            <th>Estado</th>
            <th>Acciones</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in rubros" :key="r.id">
            <td>{{ r.nombre }}</td>
            <td>
              <span :class="['badge', r.proveedores_por_defecto >= porSubnota ? 'badge-green' : r.proveedores_por_defecto ? 'badge-pendiente' : 'badge-gray']">
                {{ r.proveedores_por_defecto || 0 }} de {{ porSubnota }}
              </span>
              <small class="rub-sub">{{ r.proveedores || 0 }} proveedor{{ r.proveedores === 1 ? '' : 'es' }} en el rubro</small>
            </td>
            <td>
              <span :class="['badge', r.activo ? 'badge-green' : 'badge-gray']">
                {{ r.activo ? 'Activo' : 'Inactivo' }}
              </span>
            </td>
            <td style="display:flex; gap:8px; flex-wrap:wrap;">
              <button class="btn-sm btn-action" style="font-size:0.78rem;" @click="abrirPorDefecto(r)">
                <i class="fas fa-truck"></i> Proveedores por defecto
              </button>
              <template v-if="authStore.isAdmin">
                <button class="btn-sm btn-edit" @click="abrirModal(r)">Editar</button>
                <button class="btn-sm" :class="r.activo ? 'btn-delete' : 'btn-action'"
                  @click="toggleActivo(r)" style="font-size:0.78rem;">
                  {{ r.activo ? 'Desactivar' : 'Activar' }}
                </button>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-else style="color:var(--color-text-muted); text-align:center; padding:24px;">
        No hay rubros registrados.
      </p>
    </div>

    <!-- Los proveedores por defecto de un rubro, en orden -->
    <div v-if="defecto" class="modal-backdrop" @click.self="defecto = null">
      <div class="modal-box" style="max-width:620px;">
        <div class="modal-header">
          <span>Proveedores por defecto · {{ defecto.rubro.nombre }}</span>
          <button class="modal-close" @click="defecto = null">✕</button>
        </div>
        <div class="modal-body">
          <p class="ayuda" style="margin-top:0;">
            A cada subnota de <strong>{{ defecto.rubro.nombre }}</strong> se le pide cotización de entrada a estos, en este orden.
            <template v-if="elegidos.length < porSubnota">Si son menos de {{ porSubnota }}, el sistema completa con otros del rubro (primero los que tienen teléfono).</template>
          </p>
          <div v-if="cargandoDefecto" class="rub-vacio">Cargando…</div>
          <template v-else>
            <ol v-if="elegidos.length" class="rub-lista">
              <li v-for="(p, i) in elegidos" :key="p.id">
                <span class="rub-nombre">{{ p.nombre }}
                  <small v-if="!p.con_telefono" class="rub-aviso" title="Sin teléfono no le llega el pedido por WhatsApp: se le manda a mano">📵 sin teléfono</small>
                  <small v-if="!p.en_rubro" class="rub-sub">(se suma al rubro)</small>
                </span>
                <button class="rub-btn" :disabled="i === 0" title="Subir" @click="mover(i, -1)">↑</button>
                <button class="rub-btn" :disabled="i === elegidos.length - 1" title="Bajar" @click="mover(i, 1)">↓</button>
                <button class="rub-btn rub-quitar" title="Sacar de los por defecto" @click="elegidos.splice(i, 1)">✕</button>
              </li>
            </ol>
            <div v-else class="rub-vacio">Todavía no hay ninguno: el sistema propone {{ porSubnota }} del rubro, primero los que tienen teléfono.</div>
            <select class="rub-agregar" :value="''" @change="agregar($event)">
              <option value="">+ Agregar un proveedor…</option>
              <optgroup v-if="delRubroSinElegir.length" :label="`De ${defecto.rubro.nombre}`">
                <option v-for="p in delRubroSinElegir" :key="p.id" :value="p.id">{{ p.nombre }}{{ p.con_telefono ? '' : ' (sin teléfono)' }}</option>
              </optgroup>
              <optgroup v-if="otrosSinElegir.length" label="Otros proveedores (se suman a este rubro)">
                <option v-for="p in otrosSinElegir" :key="p.id" :value="p.id">{{ p.nombre }}{{ p.con_telefono ? '' : ' (sin teléfono)' }}</option>
              </optgroup>
            </select>
            <p v-if="!hayCambios && defecto.propuestos.length" class="rub-hoy">
              Hoy, a una subnota de este rubro se le pediría a: <strong>{{ defecto.propuestos.map((p) => p.nombre).join(', ') }}</strong>.
            </p>
            <div style="display:flex; gap:10px; margin-top:14px;">
              <button class="btn-action btn-create-obra" style="flex:1;" :disabled="guardandoDefecto || !hayCambios" @click="guardarPorDefecto">
                {{ guardandoDefecto ? 'Guardando…' : 'Guardar' }}
              </button>
              <button class="btn-action" style="background:#6b7280;" @click="defecto = null">Cerrar</button>
            </div>
          </template>
        </div>
      </div>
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
import { useAuthStore } from "../stores/authStore.js";

const conTelefono = (p) => String(p.telefono || "").replace(/\D/g, "").length >= 8;

export default {
  name: "RubrosView",
  setup() { return { toast: useToast(), authStore: useAuthStore() }; },
  data() {
    return {
      rubros: [],
      loading: false,
      modalOpen: false,
      editingId: null,
      form: { nombre: "", activo: true },
      // Los proveedores por defecto del rubro abierto (15/12/2026).
      porSubnota: 5,
      defecto: null, elegidos: [], todos: [], cargandoDefecto: false, guardandoDefecto: false,
    };
  },
  computed: {
    delRubroSinElegir() {
      const ya = new Set(this.elegidos.map((p) => p.id));
      return (this.defecto?.proveedores || []).filter((p) => p.activo && !ya.has(p.id));
    },
    otrosSinElegir() {
      const ya = new Set([...this.elegidos.map((p) => p.id), ...(this.defecto?.proveedores || []).map((p) => p.id)]);
      return this.todos.filter((p) => !ya.has(p.id));
    },
    hayCambios() {
      const antes = (this.defecto?.proveedores || []).filter((p) => p.por_defecto).map((p) => p.id).join(",");
      return antes !== this.elegidos.map((p) => p.id).join(",");
    },
  },
  methods: {
    async abrirPorDefecto(rubro) {
      this.defecto = { rubro, proveedores: [], propuestos: [] };
      this.elegidos = [];
      this.cargandoDefecto = true;
      try {
        const [{ data }, todos] = await Promise.all([
          api.get(`/rubros/${rubro.id}/proveedores`),
          this.todos.length ? Promise.resolve(null) : api.get("/proveedores"),
        ]);
        if (todos) {
          this.todos = (todos.data || []).filter((p) => p.activo)
            .map((p) => ({ id: p.id, nombre: p.nombre, con_telefono: conTelefono(p) }))
            .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), "es"));
        }
        this.mostrarPorDefecto(data);
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudieron traer los proveedores del rubro.");
        this.defecto = null;
      } finally { this.cargandoDefecto = false; }
    },
    mostrarPorDefecto(data) {
      this.porSubnota = data.cantidad_por_subnota || this.porSubnota;
      this.defecto = { rubro: data.rubro, proveedores: data.proveedores || [], propuestos: data.propuestos || [] };
      this.elegidos = this.defecto.proveedores.filter((p) => p.por_defecto).map((p) => ({ ...p, en_rubro: true }));
    },
    agregar(e) {
      const id = Number(e.target.value);
      e.target.value = "";
      if (!id) return;
      const delRubro = this.defecto.proveedores.find((p) => p.id === id);
      const p = delRubro || this.todos.find((x) => x.id === id);
      if (p) this.elegidos.push({ ...p, en_rubro: !!delRubro });
    },
    mover(i, paso) {
      const [p] = this.elegidos.splice(i, 1);
      this.elegidos.splice(i + paso, 0, p);
    },
    async guardarPorDefecto() {
      this.guardandoDefecto = true;
      try {
        const { data } = await api.put(`/rubros/${this.defecto.rubro.id}/por-defecto`, { proveedores: this.elegidos.map((p) => p.id) });
        this.mostrarPorDefecto(data);
        this.toast.success(`Listo: ${this.elegidos.length} proveedor${this.elegidos.length === 1 ? '' : 'es'} por defecto en ${data.rubro.nombre}.`);
        await this.cargarRubros();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudieron guardar los proveedores por defecto.");
      } finally { this.guardandoDefecto = false; }
    },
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

<style scoped>
/* Los proveedores por defecto de cada rubro (15/12/2026). */
.ayuda { color: var(--color-text-muted); font-size: 0.88rem; line-height: 1.5; margin: 4px 0 14px; }
.rub-sub { display: block; color: var(--color-text-muted); font-size: 0.76rem; }
.rub-lista { margin: 0 0 10px; padding-left: 22px; }
.rub-lista li { display: flex; align-items: center; gap: 6px; padding: 6px 0; border-bottom: 1px solid var(--color-surface-2, #eef2f7); }
.rub-nombre { flex: 1; min-width: 0; font-size: 0.9rem; }
.rub-aviso { color: #b45309; font-size: 0.76rem; margin-left: 6px; }
.rub-btn { border: none; background: #eef2f7; border-radius: 6px; padding: 3px 9px; cursor: pointer; font-size: 0.85rem; }
.rub-btn:disabled { opacity: 0.35; cursor: default; }
.rub-quitar { color: #b91c1c; }
.rub-agregar { width: 100%; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 8px; }
.rub-vacio { color: var(--color-text-muted); font-size: 0.88rem; padding: 8px 0 12px; }
.rub-hoy { font-size: 0.84rem; color: var(--color-text-muted); margin: 10px 0 0; }
</style>
