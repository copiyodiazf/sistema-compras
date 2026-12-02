<template>
  <div>
    <div class="card" style="margin-bottom:16px;">
      <div class="card-title" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <span>💲 Cotizaciones — Nota N° {{ nota?.numero }}</span>
        <button class="btn-action btn-proveedores" @click="iniciarFormCot(null)">
          <i class="fas fa-plus"></i> Nueva Cotización
        </button>
      </div>

      <!-- Info nota -->
      <div v-if="nota" style="background:var(--color-surface-2); padding:12px 16px; border-radius:8px; margin-bottom:16px; font-size:0.9rem;">
        <strong>Obra:</strong> {{ nota.obra?.nombre || '—' }} &nbsp;|&nbsp;
        <strong>Fecha:</strong> {{ formatFecha(nota.fecha) }} &nbsp;|&nbsp;
        <strong>Estado:</strong> <span class="badge badge-green">Aprobada</span>
      </div>

      <!-- Cotizaciones existentes -->
      <div v-if="cotizaciones.length">
        <div v-for="cot in cotizaciones" :key="cot.id" class="cot-card">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
            <div>
              <strong>{{ cot.proveedor?.nombre }}</strong>
              <span style="color:var(--color-text-muted); font-size:0.85rem; margin-left:10px;">{{ formatFecha(cot.fecha) }}</span>
              <!-- Se le pidió por WhatsApp al aprobar la nota: si contesta con su
                   presupuesto se carga solo; si no, se cargan los precios con Editar. -->
              <span v-if="cot.estado === 'pendiente'" class="badge badge-yellow" style="margin-left:10px;">Esperando respuesta</span>
              <span v-else-if="cot.estado === 'adjudicada'" class="badge badge-green" style="margin-left:10px;">Adjudicada</span>
            </div>
            <div style="display:flex; gap:8px;">
              <button class="btn-sm btn-edit" @click="iniciarFormCot(cot)">Editar</button>
              <button class="btn-sm btn-delete" @click="eliminarCotizacion(cot.id)">Eliminar</button>
            </div>
          </div>
          <p v-if="!(cot.items || []).length" style="font-size:0.85rem; color:var(--color-text-muted); margin:0 0 8px;">
            Todavía sin precios.
          </p>
          <table v-else class="tabla-gastos" style="font-size:0.85rem;">
            <thead>
              <tr>
                <th>Rubro</th>
                <th>Material</th>
                <th>Cantidad</th>
                <th>Precio Unit.</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="ci in cot.items" :key="ci.id">
                <td>{{ ci.notaPedidoItem?.rubro?.nombre || '—' }}</td>
                <td>{{ ci.notaPedidoItem?.descripcion || '—' }}</td>
                <td>{{ ci.notaPedidoItem?.cantidad }} {{ ci.notaPedidoItem?.unidad }}</td>
                <td>{{ formatMonto(ci.precio_unitario) }}</td>
                <td>{{ formatMonto(ci.total) }}</td>
              </tr>
            </tbody>
          </table>
          <p v-if="cot.observaciones" style="font-size:0.85rem; color:var(--color-text-muted); margin-top:8px;">
            Obs: {{ cot.observaciones }}
          </p>
        </div>
      </div>
      <p v-else style="text-align:center; color:var(--color-text-muted); padding:20px;">
        No hay cotizaciones cargadas aún.
      </p>
    </div>

    <!-- Formulario nueva/editar cotización -->
    <div v-if="mostrarFormulario" class="card">
      <div class="card-title">{{ editingCotId ? '✏️ Editar Cotización' : '➕ Nueva Cotización' }}</div>

      <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:16px; margin-bottom:20px;">
        <div class="form-group" style="margin:0;">
          <label>Proveedor *</label>
          <select v-model="formCot.proveedor_id">
            <option value="">Seleccionar</option>
            <option v-for="p in proveedores" :key="p.id" :value="p.id">{{ p.nombre }}</option>
          </select>
        </div>
        <div class="form-group" style="margin:0;">
          <label>Fecha cotización</label>
          <input type="date" v-model="formCot.fecha" />
        </div>
        <div class="form-group" style="margin:0;">
          <label>Observaciones</label>
          <input type="text" v-model="formCot.observaciones" placeholder="Opcional" />
        </div>
      </div>

      <h4 style="color:var(--color-accent); margin-bottom:12px;">Precios por ítem</h4>
      <table class="tabla-gastos">
        <thead>
          <tr>
            <th>Rubro</th>
            <th>Descripción</th>
            <th>Cantidad</th>
            <th>Precio Unitario *</th>
            <th>Total</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in formCot.items" :key="item.nota_pedido_item_id">
            <td>{{ item.rubro }}</td>
            <td>{{ item.descripcion }}</td>
            <td>{{ item.cantidad }} {{ item.unidad }}</td>
            <td>
              <input type="number" v-model="item.precio_unitario" min="0" step="0.01"
                @input="calcularTotal(item)" style="width:120px;" placeholder="0.00" />
            </td>
            <td>{{ formatMonto(item.total) }}</td>
          </tr>
        </tbody>
      </table>

      <div style="display:flex; gap:12px; margin-top:16px;">
        <button class="btn-action btn-proveedores" @click="guardarCotizacion" :disabled="loading" style="flex:1;">
          <span v-if="loading"><i class="fas fa-spinner fa-spin"></i></span>
          <span v-else>{{ editingCotId ? 'Guardar cambios' : 'Guardar cotización' }}</span>
        </button>
        <button class="btn-action" style="background:#6b7280;" @click="mostrarFormulario = false">Cancelar</button>
      </div>
    </div>

    <div style="margin-top:16px;">
      <button class="btn-action" style="background:#6b7280;" @click="$router.push({ name: 'NotaPedidoDetalle', params: { notaId } })">
        ← Volver a la nota
      </button>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";

// El día de hoy en Argentina: con toISOString (UTC), después de las 21 ya era mañana.
const hoyArgentina = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());

export default {
  name: "CotizacionView",
  props: ["notaId"],
  setup() { return { toast: useToast() }; },
  data() {
    return {
      nota: null,
      cotizaciones: [],
      proveedores: [],
      loading: false,
      mostrarFormulario: false,
      editingCotId: null,
      formCot: { proveedor_id: "", fecha: new Date().toISOString().split("T")[0], observaciones: "", items: [] },
    };
  },
  methods: {
    formatFecha(f) {
      if (!f) return "—";
      const d = new Date(f + "T00:00:00");
      return `${String(d.getDate()).padStart(2,"0")}/${String(d.getMonth()+1).padStart(2,"0")}/${d.getFullYear()}`;
    },
    formatMonto(v) {
      if (v === null || v === undefined || v === "") return "—";
      return `$${Number(v).toLocaleString("es-AR", { minimumFractionDigits: 2 })}`;
    },
    calcularTotal(item) {
      item.total = Number(item.precio_unitario || 0) * Number(item.cantidad || 1);
    },
    async cargarDatos() {
      try {
        const [notaRes, cotRes, provRes] = await Promise.all([
          api.get(`/notas-pedido/${this.notaId}`),
          api.get(`/cotizaciones/nota/${this.notaId}`),
          api.get("/proveedores"),
        ]);
        this.nota = notaRes.data;
        this.cotizaciones = cotRes.data || [];
        this.proveedores = (provRes.data || []).filter((p) => p.activo);
      } catch { this.toast.error("Error al cargar datos."); }
    },
    iniciarFormCot(cot = null) {
      this.editingCotId = cot ? cot.id : null;
      if (cot) {
        this.formCot = {
          proveedor_id: cot.proveedor_id,
          fecha: cot.fecha || hoyArgentina(),
          observaciones: cot.observaciones || "",
          items: (this.nota?.items || []).map((notaItem) => {
            const cotItem = cot.items?.find((ci) => ci.nota_pedido_item_id === notaItem.id);
            return {
              nota_pedido_item_id: notaItem.id,
              descripcion: notaItem.descripcion,
              cantidad: notaItem.cantidad,
              unidad: notaItem.unidad,
              rubro: notaItem.rubro?.nombre || "",
              precio_unitario: cotItem ? cotItem.precio_unitario : "",
              total: cotItem ? cotItem.total : 0,
            };
          }),
        };
      } else {
        this.formCot = {
          proveedor_id: "",
          fecha: hoyArgentina(),
          observaciones: "",
          items: (this.nota?.items || []).map((i) => ({
            nota_pedido_item_id: i.id,
            descripcion: i.descripcion,
            cantidad: i.cantidad,
            unidad: i.unidad,
            rubro: i.rubro?.nombre || "",
            precio_unitario: "",
            total: 0,
          })),
        };
      }
      this.mostrarFormulario = true;
    },
    async guardarCotizacion() {
      if (!this.formCot.proveedor_id) {
        this.toast.warning("Seleccioná un proveedor.");
        return;
      }
      const sinPrecio = this.formCot.items.filter(i => i.precio_unitario === "" || i.precio_unitario === null || i.precio_unitario === undefined);
      if (sinPrecio.length > 0) {
        const nombres = sinPrecio.map(i => i.descripcion).join(", ");
        if (!confirm(`Los siguientes ítems no tienen precio y no se guardarán:\n${nombres}\n\n¿Continuar de todos modos?`)) return;
      }
      this.loading = true;
      const payload = {
        proveedor_id: this.formCot.proveedor_id,
        fecha: this.formCot.fecha,
        observaciones: this.formCot.observaciones,
        items: this.formCot.items
          .filter((i) => i.precio_unitario !== "" && i.precio_unitario !== null)
          .map((i) => ({
            nota_pedido_item_id: i.nota_pedido_item_id,
            precio_unitario: Number(i.precio_unitario),
            total: Number(i.total),
          })),
      };
      try {
        if (this.editingCotId) {
          await api.put(`/cotizaciones/${this.editingCotId}`, payload);
          this.toast.success("Cotización actualizada.");
        } else {
          // Si el proveedor ya tenía cotización en la nota, el servidor completa
          // esa (una por proveedor y nota) y lo dice.
          const { data } = await api.post(`/cotizaciones/nota/${this.notaId}`, payload);
          this.toast.success(data?.actualizada ? "Ese proveedor ya tenía cotización en esta nota: se completó con estos precios." : "Cotización guardada.");
        }
        this.mostrarFormulario = false;
        await this.cargarDatos();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al guardar.");
      } finally { this.loading = false; }
    },
    async eliminarCotizacion(id) {
      if (!confirm("¿Eliminar esta cotización?")) return;
      try {
        await api.delete(`/cotizaciones/${id}`);
        this.toast.success("Cotización eliminada.");
        await this.cargarDatos();
      } catch { this.toast.error("Error al eliminar."); }
    },
  },
  mounted() { this.cargarDatos(); },
};
</script>

<style scoped>
.cot-card {
  background: var(--color-surface-2);
  border-radius: 10px;
  padding: 16px;
  margin-bottom: 16px;
  border: 1px solid rgba(var(--accent-rgb),0.1);
}
</style>
