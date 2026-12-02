<template>
  <div>
    <div v-if="loading" style="text-align:center; padding:40px;">
      <i class="fas fa-spinner fa-spin fa-2x"></i>
    </div>

    <template v-else-if="nota">
      <!-- Info de la nota -->
      <div class="card hoja-nota" style="margin-bottom:16px;">
        <EncabezadoImpreso :titulo="`Nota de pedido N° ${nota.numero}`">
          <div><span>Estado</span> {{ estadoLabel(nota.estado) }}</div>
        </EncabezadoImpreso>
        <div class="card-title no-print" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
          <span>📋 Nota de Pedido N° {{ nota.numero }}</span>
          <span :class="['badge', estadoClass(nota.estado)]" style="font-size:0.95rem; padding:6px 16px;">
            {{ estadoLabel(nota.estado) }}
          </span>
        </div>

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:16px; margin-bottom:20px;">
          <div class="info-field">
            <span class="info-label">Obra</span>
            <span class="info-value">{{ nota.obra?.nombre || '—' }}</span>
          </div>
          <div class="info-field">
            <span class="info-label">Fecha</span>
            <span class="info-value">{{ formatFecha(nota.fecha) }}</span>
          </div>
          <div class="info-field">
            <span class="info-label">Creado por</span>
            <span class="info-value">{{ nota.creadoPor?.nombre || '—' }}</span>
          </div>
          <div class="info-field" v-if="nota.notas_gestion">
            <span class="info-label">Notas de Gestión</span>
            <span class="info-value">{{ nota.notas_gestion }}</span>
          </div>
          <div class="info-field" v-if="nota.estado === 'rechazada' && nota.motivo_rechazo">
            <span class="info-label" style="color:var(--color-red);">Motivo de rechazo</span>
            <span class="info-value">{{ nota.motivo_rechazo }}</span>
          </div>
        </div>

        <!-- Ítems -->
        <table class="tabla-gastos">
          <thead>
            <tr>
              <th>Rubro</th>
              <th>Descripción</th>
              <th>Cantidad</th>
              <th>Unidad</th>
              <th>Observaciones</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in nota.items" :key="item.id">
              <td><span class="badge badge-gray">{{ item.rubro?.nombre || '—' }}</span></td>
              <td>{{ item.descripcion }}</td>
              <td>{{ formatCantidad(item.cantidad) }}</td>
              <td>{{ item.unidad }}</td>
              <td>{{ item.observaciones || '—' }}</td>
            </tr>
          </tbody>
        </table>

        <!-- Solo en el papel: quién la pidió y quién la aprueba. -->
        <div class="firmas solo-papel">
          <div>Solicitó: {{ nota.creadoPor?.nombre || '' }}</div>
          <div>Aprobó (Control de gestión)</div>
        </div>
      </div>

      <!-- Stepper de estado -->
      <div class="card no-print" style="padding:16px; margin-bottom:16px;">
        <div class="stepper">
          <div class="step">
            <div :class="['step-dot', stepClass('borrador')]">1</div>
            <div class="step-label">Borrador</div>
          </div>
          <div class="step-line"></div>
          <div class="step">
            <div :class="['step-dot', stepClass('pendiente_gestion')]">2</div>
            <div class="step-label">Pend. Gestión</div>
          </div>
          <div class="step-line"></div>
          <div class="step">
            <div :class="['step-dot', stepClass('aprobada')]">3</div>
            <div class="step-label">Aprobada</div>
          </div>
          <div class="step-line"></div>
          <div class="step">
            <div :class="['step-dot', nota.estado === 'rechazada' ? 'step-rechazada' : stepClass('cotizaciones')]">4</div>
            <div class="step-label">{{ nota.estado === 'rechazada' ? 'Rechazada' : 'Cotizaciones' }}</div>
          </div>
        </div>
      </div>

      <!-- Botones de acción -->
      <div class="card no-print" style="padding:16px;">
        <div style="display:flex; gap:10px; flex-wrap:wrap;">
          <button v-if="puedeEditar" class="btn-action btn-info" @click="irEditar">
            <i class="fas fa-edit"></i> Editar
          </button>
          <button v-if="puedeEnviar" class="btn-action btn-notas" @click="enviar" :disabled="loadingAction">
            <i class="fas fa-paper-plane"></i> Enviar a Gestión
          </button>
          <button v-if="puedeAprobar" class="btn-action btn-create-obra" @click="aprobar" :disabled="loadingAction">
            <i class="fas fa-check-circle"></i> Aprobar
          </button>
          <button v-if="puedeRechazar" class="btn-action btn-delete" @click="mostrarModalRechazo = true" :disabled="loadingAction">
            <i class="fas fa-times-circle"></i> Rechazar
          </button>
          <button v-if="puedeCotizar" class="btn-action btn-proveedores" @click="irCotizar">
            <i class="fas fa-dollar-sign"></i> Cargar Cotizaciones
          </button>
          <!-- Si el WhatsApp falló al aprobar, el proveedor perdió el mensaje o
               se cargó un proveedor nuevo en el rubro. -->
          <button v-if="puedeCotizar" class="btn-action btn-notas" @click="reenviarPedido" :disabled="loadingAction">
            <i class="fab fa-whatsapp"></i> Reenviar pedido de cotización
          </button>
          <button v-if="puedeVerComparativo" class="btn-action btn-admin" @click="irComparativo">
            <i class="fas fa-table"></i> Cuadro Comparativo
          </button>
          <button v-if="authStore.canApproveNota || authStore.canModify" class="btn-action btn-info" @click="imprimirPDF">
            <i class="fas fa-print"></i> Imprimir PDF
          </button>
          <button class="btn-action" style="background:#6b7280;" @click="irVolver">
            ← Volver
          </button>
        </div>

        <!-- Campo notas_gestion para aprobación -->
        <div v-if="puedeAprobar" class="form-group" style="margin-top:16px;">
          <label>Notas de Gestión (opcional)</label>
          <textarea v-model="notasGestion" rows="3" placeholder="Observaciones al aprobar..."></textarea>
        </div>
      </div>

      <!-- Modal rechazo -->
      <div v-if="mostrarModalRechazo" class="modal-backdrop" @click.self="mostrarModalRechazo = false">
        <div class="modal-box" style="max-width:440px;">
          <div class="modal-header">
            <span>Rechazar Nota de Pedido</span>
            <button class="modal-close" @click="mostrarModalRechazo = false">✕</button>
          </div>
          <div class="modal-body">
            <div class="form-group">
              <label>Motivo del rechazo</label>
              <textarea v-model="motivoRechazo" rows="4" placeholder="Indicá el motivo del rechazo..."></textarea>
            </div>
            <div style="display:flex; gap:10px; margin-top:12px;">
              <button class="btn-action btn-delete" @click="rechazar" :disabled="loadingAction" style="flex:1;">
                <span v-if="loadingAction"><i class="fas fa-spinner fa-spin"></i></span>
                <span v-else>Confirmar rechazo</span>
              </button>
              <button class="btn-action" style="background:#6b7280;" @click="mostrarModalRechazo = false">Cancelar</button>
            </div>
          </div>
        </div>
      </div>
    </template>

    <p v-else style="text-align:center; color:var(--color-text-muted); padding:40px;">
      Nota no encontrada.
    </p>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";
import EncabezadoImpreso from "../components/EncabezadoImpreso.vue";

export default {
  name: "NotaPedidoDetalleView",
  components: { EncabezadoImpreso },
  props: ["notaId", "obraId"],
  setup() {
    return { toast: useToast(), authStore: useAuthStore() };
  },
  data() {
    return {
      nota: null,
      loading: true,
      loadingAction: false,
      mostrarModalRechazo: false,
      motivoRechazo: "",
      notasGestion: "",
    };
  },
  watch: {
    notaId() { this.cargarNota(); },
  },
  computed: {
    puedeEnviar() { return this.nota?.estado === "borrador" && this.authStore.canCreateNota; },
    puedeAprobar() { return this.nota?.estado === "pendiente_gestion" && this.authStore.canApproveNota; },
    puedeRechazar() { return this.nota?.estado === "pendiente_gestion" && this.authStore.canApproveNota; },
    puedeEditar() {
      if (!this.nota) return false;
      if (this.nota.estado === "borrador" && this.authStore.canCreateNota) return true;
      if (this.nota.estado === "pendiente_gestion" && this.authStore.canApproveNota) return true;
      return false;
    },
    puedeCotizar() { return this.nota?.estado === "aprobada" && this.authStore.canEnterCotizaciones; },
    puedeVerComparativo() { return this.nota?.estado === "aprobada" && this.authStore.canAccessNotas; },
    stepEstadoFinal() {
      if (this.nota?.estado === "rechazada") return "step-rechazada";
      if (this.nota?.estado === "aprobada") return "step-done";
      return "step-pending";
    },
  },
  methods: {
    formatFecha(f) {
      if (!f) return "—";
      const d = new Date(f + "T00:00:00");
      return `${String(d.getDate()).padStart(2,"0")}/${String(d.getMonth()+1).padStart(2,"0")}/${d.getFullYear()}`;
    },
    // La base devuelve "6.000" (tres decimales): leído en castellano parecen
    // seis mil. Se muestra 6, y 2,5 si tiene decimales.
    formatCantidad(c) {
      const n = Number(c);
      return c === null || c === undefined || c === "" || !Number.isFinite(n) ? (c ?? "—") : n.toLocaleString("es-AR", { maximumFractionDigits: 3 });
    },
    estadoClass(estado) {
      const map = { borrador: "badge-gray", pendiente_gestion: "badge-yellow", aprobada: "badge-green", rechazada: "badge-red" };
      return map[estado] || "badge-gray";
    },
    estadoLabel(estado) {
      const map = { borrador: "Borrador", pendiente_gestion: "Pendiente de Gestión", aprobada: "Aprobada", rechazada: "Rechazada" };
      return map[estado] || estado;
    },
    async cargarNota() {
      this.loading = true;
      try {
        const res = await api.get(`/notas-pedido/${this.notaId}`);
        this.nota = res.data;
        this.notasGestion = res.data.notas_gestion || "";
      } catch { this.toast.error("Error al cargar la nota."); }
      finally { this.loading = false; }
    },
    async enviar() {
      if (!confirm("¿Enviar esta nota a Control de Gestión?")) return;
      this.loadingAction = true;
      try {
        await api.put(`/notas-pedido/${this.notaId}/enviar`);
        this.toast.success("Nota enviada a Control de Gestión. Se envió notificación por WhatsApp y email.");
        await this.cargarNota();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al enviar.");
      } finally { this.loadingAction = false; }
    },
    async aprobar() {
      if (!confirm("¿Aprobar esta nota de pedido? Se enviará WhatsApp a los proveedores correspondientes.")) return;
      this.loadingAction = true;
      try {
        // El servidor dice a qué proveedores les llegó el pedido y a cuáles no.
        const { data } = await api.put(`/notas-pedido/${this.notaId}/aprobar`, { notas_gestion: this.notasGestion });
        const fallo = (data?.pedidos?.fallidos || []).length > 0;
        this.toast[fallo ? "warning" : "success"](data?.message || "Nota aprobada.", { timeout: fallo ? 15000 : 8000 });
        await this.cargarNota();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al aprobar.");
      } finally { this.loadingAction = false; }
    },
    async reenviarPedido() {
      if (!confirm("¿Reenviar el pedido de cotización por WhatsApp a los proveedores que todavía no contestaron?")) return;
      this.loadingAction = true;
      try {
        const { data } = await api.post(`/notas-pedido/${this.notaId}/reenviar-pedido`, {});
        const fallo = (data?.pedidos?.fallidos || []).length > 0;
        this.toast[fallo ? "warning" : "success"](data?.message || "Pedido reenviado.", { timeout: fallo ? 15000 : 8000 });
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo reenviar el pedido.");
      } finally { this.loadingAction = false; }
    },
    async rechazar() {
      this.loadingAction = true;
      try {
        await api.put(`/notas-pedido/${this.notaId}/rechazar`, { motivo_rechazo: this.motivoRechazo });
        this.toast.success("Nota rechazada.");
        this.mostrarModalRechazo = false;
        await this.cargarNota();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al rechazar.");
      } finally { this.loadingAction = false; }
    },
    irVolver() {
      if (this.obraId) {
        this.$router.push({ name: "NotasPedidoObra", params: { obraId: this.obraId } });
      } else {
        this.$router.push({ name: "NotasPedido" });
      }
    },
    irEditar() {
      if (this.obraId) {
        this.$router.push({ name: "EditarNotaPedidoObra", params: { obraId: this.obraId, notaId: this.notaId } });
      } else {
        this.$router.push({ name: "EditarNotaPedido", params: { notaId: this.notaId } });
      }
    },
    irCotizar() {
      if (this.obraId) {
        this.$router.push({ name: "CotizarNotaObra", params: { obraId: this.obraId, notaId: this.notaId } });
      } else {
        this.$router.push({ name: "CotizarNota", params: { notaId: this.notaId } });
      }
    },
    irComparativo() {
      if (this.obraId) {
        this.$router.push({ name: "CuadroComparativoObra", params: { obraId: this.obraId, notaId: this.notaId } });
      } else {
        this.$router.push({ name: "CuadroComparativo", params: { notaId: this.notaId } });
      }
    },
    stepClass(estado) {
      const orden = ["borrador", "pendiente_gestion", "aprobada"];
      const actual = this.nota?.estado;
      const idxActual = orden.indexOf(actual);
      const idxEstado = orden.indexOf(estado);
      if (actual === "rechazada" && estado === "pendiente_gestion") return "step-rechazada";
      if (idxActual > idxEstado) return "step-done";
      if (idxActual === idxEstado) return "step-activo";
      return "step-pending";
    },
    imprimirPDF() { window.print(); },
  },
  mounted() { this.cargarNota(); },
};
</script>

<style scoped>
.info-field { display: flex; flex-direction: column; gap: 2px; }
.info-label { font-size: 0.78rem; color: var(--color-text-muted); text-transform: uppercase; letter-spacing: 0.04em; font-weight: 600; }
.info-value { font-size: 0.95rem; font-weight: 500; }

/* Stepper */
.stepper {
  display: flex;
  align-items: center;
  gap: 0;
}
.step {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  flex: 1;
}
.step-dot {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 0.82rem;
  font-weight: 700;
  background: #e5e7eb;
  color: #6b7280;
  transition: all 0.3s;
}
.step-dot.step-activo { background: var(--color-accent); color: #fff; }
.step-dot.step-done { background: var(--color-green); color: #fff; }
.step-dot.step-rechazada { background: var(--color-red); color: #fff; }
.step-dot.step-pending { background: #e5e7eb; color: #9ca3af; }
.step-label { font-size: 0.72rem; color: var(--color-text-muted); text-align: center; white-space: nowrap; }
.step-line { flex: 1; height: 2px; background: #e5e7eb; min-width: 20px; }

/* Print: la nota sale como un papel de la empresa (EncabezadoImpreso arriba,
   la tabla con el color de la empresa y las firmas al pie), no como la pantalla. */
.solo-papel { display: none; }
.firmas { margin-top: 56px; justify-content: space-around; font-size: 11px; }
.firmas div { border-top: 1px solid #333; padding-top: 4px; min-width: 200px; text-align: center; }
@media print {
  .no-print { display: none !important; }
  .header, .sidebar, .btn-action { display: none !important; }
  .hoja-nota { box-shadow: none !important; border: none !important; padding: 0 !important; }
  .hoja-nota * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .hoja-nota th { background: var(--color-accent) !important; color: #fff !important; }
  /* Más lugar para la descripción: si no, cada ítem ocupaba cuatro renglones y la nota tres hojas. */
  .hoja-nota table { font-size: 9.5pt; }
  .hoja-nota th, .hoja-nota td { padding: 5px 8px !important; }
  .hoja-nota td:nth-child(2) { width: 44%; }
  .hoja-nota .badge { font-size: 7pt; padding: 2px 6px; }
  .hoja-nota tbody tr:nth-child(even) td { background: rgba(var(--accent-rgb), .05); }
  .firmas.solo-papel { display: flex; }
}
</style>
