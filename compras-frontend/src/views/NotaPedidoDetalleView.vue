<template>
  <div>
    <div v-if="loading" style="text-align:center; padding:40px;">
      <i class="fas fa-spinner fa-spin fa-2x"></i>
    </div>

    <template v-else-if="nota">
      <!-- La nota -->
      <div class="card hoja-nota" style="margin-bottom:16px;">
        <EncabezadoImpreso :titulo="`Nota de pedido N° ${nota.numero}`">
          <div><span>Estado</span> {{ estado.texto }}</div>
        </EncabezadoImpreso>
        <div class="card-title no-print cabeza">
          <span>📋 Nota de Pedido N° {{ nota.numero }}</span>
          <span :class="['badge', estado.clase]" style="font-size:0.95rem; padding:6px 16px;">{{ estado.texto }}</span>
        </div>

        <!-- Devuelta: el jefe ve por qué, bien a la vista. -->
        <div v-if="nota.estado === 'rechazada'" class="devuelta">
          <strong><i class="fas fa-rotate-left"></i> Compras te la devolvió:</strong>
          <p>{{ nota.motivo_rechazo || "Sin motivo escrito." }}</p>
          <small v-if="authStore.canCreateNota">Corregila con "Editar" y volvé a mandarla a Compras.</small>
        </div>

        <div class="datos">
          <div class="info-field"><span class="info-label">Obra</span><span class="info-value">{{ nota.obra?.nombre || '—' }}</span></div>
          <div class="info-field"><span class="info-label">Fecha</span><span class="info-value">{{ fecha(nota.fecha) }}</span></div>
          <div class="info-field"><span class="info-label">Pidió</span><span class="info-value">{{ nota.creadoPor?.nombre || '—' }}</span></div>
          <div class="info-field" v-if="nota.notas_gestion"><span class="info-label">Notas de gestión (circuito anterior)</span><span class="info-value">{{ nota.notas_gestion }}</span></div>
        </div>

        <table class="tabla-gastos">
          <thead><tr><th>Rubro</th><th>Descripción</th><th>Cantidad</th><th>Unidad</th><th>Observaciones</th></tr></thead>
          <tbody>
            <tr v-for="item in nota.items" :key="item.id">
              <td><span class="badge badge-gray">{{ item.rubro?.nombre || '—' }}</span></td>
              <td>{{ item.descripcion }}</td>
              <td>{{ cantidad(item.cantidad) }}</td>
              <td>{{ item.unidad }}</td>
              <td>{{ item.observaciones || '—' }}</td>
            </tr>
          </tbody>
        </table>

        <!-- Solo en el papel: quién la pidió y quién la autoriza. -->
        <div class="firmas solo-papel">
          <div>Solicitó: {{ nota.creadoPor?.nombre || '' }}</div>
          <div>Autorizó (Compras)</div>
        </div>
      </div>

      <!-- Por dónde va -->
      <div class="card no-print" style="padding:16px; margin-bottom:16px;">
        <div class="stepper">
          <template v-for="(p, k) in pasos" :key="p.estado">
            <div v-if="k" class="step-line"></div>
            <div class="step">
              <div :class="['step-dot', claseDePaso(k)]">{{ k + 1 }}</div>
              <div class="step-label">{{ p.texto }}</div>
            </div>
          </template>
        </div>
      </div>

      <!-- Compras, con la nota recién llegada: la vista previa de subnotas. -->
      <VistaPreviaSubnotas
        v-if="nota.estado === 'enviada' && authStore.canAutorizar && datosSub"
        class="no-print" style="margin-bottom:16px;"
        :nota-id="notaId" :subnotas="datosSub.subnotas" :sin-subnota="datosSub.sin_subnota" :proveedores="proveedores"
        @cambio="cargarSubnotas" @devuelta="cargarTodo" @autorizada="alAutorizar" />

      <!-- En cotización o cerrada (o en Compras, para los demás): cada subnota y cómo va. -->
      <div v-else-if="datosSub?.subnotas?.length" class="card no-print" style="margin-bottom:16px;">
        <div class="card-title">Subnotas</div>
        <p v-if="nota.estado === 'enviada'" class="ayuda">La nota está en Compras: la están revisando para pedir los precios.</p>
        <div class="subnotas">
          <div v-for="s in datosSub.subnotas" :key="s.id" class="sub">
            <div class="sub-titulo"><span class="codigo">{{ s.codigo }}</span> {{ s.nombre }}</div>
            <div class="sub-dato">{{ s.items.length }} material(es) · {{ s.proveedores.length }} proveedor(es) · {{ contestaron(s) }} contestaron</div>
            <div class="sub-dato">
              <span v-if="adjudicadoA(s)" class="badge badge-green">Adjudicada a {{ adjudicadoA(s) }}</span>
              <span v-else-if="nota.estado !== 'enviada'" class="badge badge-yellow">Cotizando</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Botones -->
      <div class="card no-print" style="padding:16px;">
        <div class="botones">
          <button v-if="puedeEditar" class="btn-action btn-info" @click="irA('EditarNotaPedido')">
            <i class="fas fa-edit"></i> Editar
          </button>
          <button v-if="puedeEnviar" class="btn-action btn-notas" @click="enviar" :disabled="loadingAction">
            <i class="fas fa-paper-plane"></i> Enviar a Compras
          </button>
          <button v-if="enCotizacion && authStore.canEnterCotizaciones" class="btn-action btn-proveedores" @click="irA('PedidosNota')">
            <i class="fab fa-whatsapp"></i> Pedidos a proveedores
          </button>
          <button v-if="enCotizacion && authStore.canVerCuadros" class="btn-action btn-admin" @click="irA('CuadroComparativo')">
            <i class="fas fa-table"></i> Cuadros comparativos
          </button>
          <button class="btn-action btn-info" @click="imprimirPDF">
            <i class="fas fa-print"></i> Imprimir
          </button>
          <button class="btn-action gris" @click="irVolver">← Volver</button>
        </div>
      </div>

      <ResultadoEnvio v-if="resultado" :pedidos="resultado.pedidos" :mensaje="resultado.message" titulo="Nota autorizada: así salieron los pedidos"
        @cerrar="resultado = null" @cambio="cargarSubnotas" />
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
import VistaPreviaSubnotas from "../components/VistaPreviaSubnotas.vue";
import ResultadoEnvio from "../components/ResultadoEnvio.vue";
import { estadoNota, fecha, cantidad, mensajeDe } from "../utils/estados.js";

// Los pasos del circuito (sin Control de Gestión desde el 02/12/2026).
const PASOS = [
  { estado: "borrador", texto: "Borrador" },
  { estado: "enviada", texto: "En Compras" },
  { estado: "en_cotizacion", texto: "En cotización" },
  { estado: "cerrada", texto: "Cerrada" },
];

export default {
  name: "NotaPedidoDetalleView",
  components: { EncabezadoImpreso, VistaPreviaSubnotas, ResultadoEnvio },
  props: ["notaId", "obraId"],
  setup() {
    return { toast: useToast(), authStore: useAuthStore(), pasos: PASOS };
  },
  data() {
    return { nota: null, datosSub: null, proveedores: [], loading: true, loadingAction: false, resultado: null };
  },
  watch: {
    notaId() { this.cargarTodo(); },
  },
  computed: {
    estado() { return estadoNota(this.nota?.estado); },
    enCotizacion() { return ["en_cotizacion", "cerrada"].includes(this.nota?.estado); },
    // El jefe de obra la corrige y la manda mientras es suya: en borrador o devuelta.
    puedeEnviar() { return ["borrador", "rechazada"].includes(this.nota?.estado) && this.authStore.canCreateNota; },
    puedeEditar() { return this.puedeEnviar; },
  },
  methods: {
    fecha, cantidad,
    claseDePaso(k) {
      const e = this.nota?.estado;
      if (e === "rechazada") return k === 0 ? "step-done" : k === 1 ? "step-rechazada" : "step-pending";
      const actual = PASOS.findIndex((p) => p.estado === e);
      if (k < actual || (e === "cerrada" && k === actual)) return "step-done";
      if (k === actual) return "step-activo";
      return "step-pending";
    },
    contestaron: (s) => s.proveedores.filter((p) => ["recibida", "recotizando", "adjudicada"].includes(p.estado)).length,
    adjudicadoA: (s) => s.proveedores.find((p) => p.adjudicada)?.nombre || null,
    async cargarTodo() {
      this.loading = true;
      try {
        const res = await api.get(`/notas-pedido/${this.notaId}`);
        this.nota = res.data;
        await this.cargarSubnotas();
        if (this.nota.estado === "enviada" && this.authStore.canAutorizar && !this.proveedores.length) {
          const { data } = await api.get("/proveedores");
          this.proveedores = (data || []).filter((p) => p.activo);
        }
      } catch (err) {
        this.nota = null;
        this.toast.error(mensajeDe(err, "Error al cargar la nota."));
      } finally { this.loading = false; }
    },
    async cargarSubnotas() {
      if (!this.nota || ["borrador", "rechazada"].includes(this.nota.estado)) { this.datosSub = null; return; }
      try {
        const { data } = await api.get(`/notas-pedido/${this.notaId}/subnotas`);
        this.datosSub = data;
        if (data?.nota?.estado && data.nota.estado !== this.nota.estado) this.nota.estado = data.nota.estado;
      } catch (err) {
        this.toast.error(mensajeDe(err, "No se pudieron cargar las subnotas."));
      }
    },
    async enviar() {
      if (!confirm("¿Mandar esta nota a Compras?")) return;
      this.loadingAction = true;
      try {
        const { data } = await api.put(`/notas-pedido/${this.notaId}/enviar`);
        this.toast.success(data?.message || "Nota enviada a Compras.");
        await this.cargarTodo();
      } catch (err) {
        this.toast.error(mensajeDe(err, "Error al enviar."));
      } finally { this.loadingAction = false; }
    },
    async alAutorizar(data) {
      this.resultado = data;
      await this.cargarTodo();
    },
    irA(nombre) {
      const conObra = this.obraId ? `${nombre}Obra` : nombre;
      this.$router.push({ name: conObra, params: { notaId: this.notaId, ...(this.obraId ? { obraId: this.obraId } : {}) } });
    },
    irVolver() {
      if (this.obraId) this.$router.push({ name: "NotasPedidoObra", params: { obraId: this.obraId } });
      else this.$router.push({ name: "NotasPedido" });
    },
    imprimirPDF() { window.print(); },
  },
  mounted() { this.cargarTodo(); },
};
</script>

<style scoped>
.cabeza { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; }
.devuelta { background: rgba(220, 38, 38, 0.08); border: 1px solid rgba(220, 38, 38, 0.25); color: #991b1b; border-radius: 10px; padding: 12px 14px; margin-bottom: 16px; }
.devuelta p { margin: 6px 0; white-space: pre-wrap; color: var(--color-text); }
.devuelta small { color: #991b1b; }
.datos { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 16px; margin-bottom: 20px; }
.info-field { display: flex; flex-direction: column; gap: 2px; }
.info-label { font-size: 0.78rem; color: var(--color-text-muted); text-transform: uppercase; letter-spacing: 0.04em; font-weight: 600; }
.info-value { font-size: 0.95rem; font-weight: 500; }
.ayuda { font-size: 0.88rem; color: var(--color-text-muted); }
.subnotas { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 10px; }
.sub { border: 1px solid var(--color-surface-2); border-radius: 10px; padding: 10px 12px; display: grid; gap: 6px; }
.sub-titulo { font-weight: 700; }
.sub-dato { font-size: 0.85rem; color: var(--color-text-muted); }
.codigo { font-size: 0.75rem; font-weight: 800; color: #fff; background: var(--color-accent); border-radius: 6px; padding: 2px 7px; margin-right: 4px; }
.botones { display: flex; gap: 10px; flex-wrap: wrap; }
.gris { background: #6b7280; }

/* Stepper */
.stepper { display: flex; align-items: center; gap: 0; }
.step { display: flex; flex-direction: column; align-items: center; gap: 6px; flex: 1; }
.step-dot { width: 32px; height: 32px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 0.82rem; font-weight: 700; background: #e5e7eb; color: #6b7280; transition: all 0.3s; }
.step-dot.step-activo { background: var(--color-accent); color: #fff; }
.step-dot.step-done { background: var(--color-green); color: #fff; }
.step-dot.step-rechazada { background: var(--color-red); color: #fff; }
.step-dot.step-pending { background: #e5e7eb; color: #9ca3af; }
.step-label { font-size: 0.72rem; color: var(--color-text-muted); text-align: center; white-space: nowrap; }
.step-line { flex: 1; height: 2px; background: #e5e7eb; min-width: 12px; }
@media (max-width: 520px) { .step-label { white-space: normal; font-size: 0.68rem; } }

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
  .hoja-nota table { font-size: 9.5pt; }
  .hoja-nota th, .hoja-nota td { padding: 5px 8px !important; }
  .hoja-nota td:nth-child(2) { width: 44%; }
  .hoja-nota .badge { font-size: 7pt; padding: 2px 6px; }
  .hoja-nota tbody tr:nth-child(even) td { background: rgba(var(--accent-rgb), .05); }
  .devuelta { display: none; }
  .firmas.solo-papel { display: flex; }
}
</style>
