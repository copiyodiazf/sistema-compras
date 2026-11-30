<template>
  <div>
    <div class="card">
      <div class="card-title" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <span>📋 {{ obraId ? `Notas de Pedido — ${obraNombre}` : 'Notas de Pedido' }}</span>
        <button v-if="authStore.canCreateNota" class="btn-action btn-notas" @click="irNuevaNota">
          <i class="fas fa-plus"></i> Nueva Nota
        </button>
      </div>

      <!-- Filtros -->
      <div style="display:flex; gap:12px; flex-wrap:wrap; margin-bottom:16px;">
        <div class="form-group" style="flex:1; min-width:160px; margin:0;">
          <label>Buscar por N° nota</label>
          <input type="text" v-model="busqueda" placeholder="Ej: 42" @input="pagina = 1" />
        </div>
        <div v-if="!obraId" class="form-group" style="flex:1; min-width:160px; margin:0;">
          <label>Obra</label>
          <select v-model="filtroObra" @change="onFiltro">
            <option value="">Todas las obras</option>
            <option v-for="o in obras" :key="o.id" :value="o.id">{{ o.nombre }}</option>
          </select>
        </div>
        <div class="form-group" style="flex:1; min-width:160px; margin:0;">
          <label>Estado</label>
          <select v-model="filtroEstado" @change="onFiltro">
            <option value="">Todos</option>
            <option v-if="!authStore.isControlGestion" value="borrador">Borrador</option>
            <option value="pendiente_gestion">Pendiente Gestión</option>
            <option value="aprobada">Aprobada</option>
            <option value="rechazada">Rechazada</option>
          </select>
        </div>
        <div style="display:flex; align-items:flex-end;">
          <button class="btn-action btn-info" @click="limpiarFiltros">Limpiar</button>
        </div>
      </div>

      <table class="tabla-gastos" v-if="notasPaginadas.length">
        <thead>
          <tr>
            <th>N°</th>
            <th>Fecha</th>
            <th v-if="!obraId">Obra</th>
            <th>Estado</th>
            <th>Creado por</th>
            <th>Ítems</th>
            <th>Acciones</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="n in notasPaginadas" :key="n.id">
            <td><strong>{{ n.numero }}</strong></td>
            <td>{{ formatFecha(n.fecha) }}</td>
            <td v-if="!obraId">{{ n.obra?.nombre || '—' }}</td>
            <td><span :class="['badge', estadoClass(n.estado)]">{{ estadoLabel(n.estado) }}</span></td>
            <td>{{ n.creadoPor?.nombre || '—' }}</td>
            <td>{{ n.items?.length ?? '—' }}</td>
            <td style="display:flex; gap:6px; flex-wrap:wrap;">
              <!-- control_gestion: botón único "Revisar / Aprobar" que va al detalle donde está el botón Aprobar -->
              <template v-if="authStore.isControlGestion">
                <button class="btn-sm btn-edit" @click="irDetalle(n.id)">
                  {{ n.estado === 'pendiente_gestion' ? '✓ Revisar / Aprobar' : 'Ver' }}
                </button>
              </template>
              <!-- otros roles: Ver + Editar cuando corresponda -->
              <template v-else>
                <button class="btn-sm btn-edit" @click="irDetalle(n.id)">Ver</button>
                <button v-if="puedeEditar(n)" class="btn-sm" style="background:var(--color-blue); color:#fff;" @click="irEditar(n.id)">
                  Editar
                </button>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-else-if="!loading" style="color:var(--color-text-muted); text-align:center; padding:24px;">
        No hay notas de pedido.
      </p>
      <p v-if="loading" style="text-align:center; padding:24px;"><i class="fas fa-spinner fa-spin"></i> Cargando...</p>

      <!-- Paginación -->
      <div v-if="totalPaginas > 1" style="display:flex; align-items:center; justify-content:center; gap:12px; margin-top:12px;">
        <button class="btn-action btn-info" :disabled="pagina === 1" @click="pagina--" style="padding:6px 14px;">← Anterior</button>
        <span style="font-size:0.9rem; color:var(--color-text-muted);">Página {{ pagina }} de {{ totalPaginas }} ({{ notasFiltradas.length }} resultados)</span>
        <button class="btn-action btn-info" :disabled="pagina === totalPaginas" @click="pagina++" style="padding:6px 14px;">Siguiente →</button>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";

export default {
  name: "NotasPedidoView",
  props: ["obraId"],
  setup() {
    return { toast: useToast(), authStore: useAuthStore() };
  },
  data() {
    const auth = useAuthStore();
    return {
      notas: [],
      obras: [],
      obraNombre: "",
      loading: false,
      filtroObra: "",
      // control_gestion ve pendientes en la vista global; en vista de obra específica ve todas
      filtroEstado: auth.isControlGestion && !this.obraId ? "pendiente_gestion" : "",
      busqueda: "",
      pagina: 1,
      porPagina: 20,
    };
  },
  watch: {
    obraId(newId) {
      this.pagina = 1;
      this.busqueda = "";
      // Al navegar a una obra específica, mostrar todas las notas (sin filtro de estado)
      // para que se vea el historial completo con sus badges de estado.
      // El filtro pendiente_gestion se mantiene solo en la vista global.
      if (newId) {
        this.filtroEstado = "";
      }
      if (newId && this.obras.length) {
        const obra = this.obras.find(o => o.id == newId);
        this.obraNombre = obra?.nombre || "";
      } else {
        this.obraNombre = "";
      }
      this.cargarNotas();
    },
  },
  computed: {
    notasFiltradas() {
      if (!this.busqueda.trim()) return this.notas;
      const q = this.busqueda.trim().toLowerCase();
      return this.notas.filter(n => String(n.numero).toLowerCase().includes(q));
    },
    totalPaginas() {
      return Math.max(1, Math.ceil(this.notasFiltradas.length / this.porPagina));
    },
    notasPaginadas() {
      const inicio = (this.pagina - 1) * this.porPagina;
      return this.notasFiltradas.slice(inicio, inicio + this.porPagina);
    },
  },
  methods: {
    formatFecha(f) {
      if (!f) return "—";
      const d = new Date(f + "T00:00:00");
      return `${String(d.getDate()).padStart(2,"0")}/${String(d.getMonth()+1).padStart(2,"0")}/${d.getFullYear()}`;
    },
    estadoClass(estado) {
      const map = { borrador: "badge-gray", pendiente_gestion: "badge-yellow", aprobada: "badge-green", rechazada: "badge-red" };
      return map[estado] || "badge-gray";
    },
    estadoLabel(estado) {
      const map = { borrador: "Borrador", pendiente_gestion: "Pend. Gestión", aprobada: "Aprobada", rechazada: "Rechazada" };
      return map[estado] || estado;
    },
    puedeEditar(nota) {
      if (this.authStore.canApproveNota && nota.estado === "pendiente_gestion") return true;
      if (this.authStore.canCreateNota && nota.estado === "borrador") return true;
      return false;
    },
    async cargarObras() {
      try {
        // Todas, también las cerradas en Costos: para filtrar se buscan notas viejas.
        const res = await api.get("/obras?todas=1");
        this.obras = res.data || [];
        if (this.obraId) {
          const obra = this.obras.find(o => o.id == this.obraId);
          this.obraNombre = obra?.nombre || "";
        }
      } catch { /* silencioso */ }
    },
    async cargarNotas() {
      this.loading = true;
      try {
        const params = {};
        if (this.obraId) params.obra_id = this.obraId;
        else if (this.filtroObra) params.obra_id = this.filtroObra;
        if (this.filtroEstado) params.estado = this.filtroEstado;
        const res = await api.get("/notas-pedido", { params });
        this.notas = res.data || [];
      } catch { this.toast.error("Error al cargar notas de pedido."); }
      finally { this.loading = false; }
    },
    onFiltro() { this.pagina = 1; this.cargarNotas(); },
    limpiarFiltros() {
      this.filtroObra = "";
      this.filtroEstado = "";
      this.busqueda = "";
      this.pagina = 1;
      this.cargarNotas();
    },
    irNuevaNota() {
      if (this.obraId) {
        this.$router.push({ name: "NuevaNotaPedidoObra", params: { obraId: this.obraId } });
      } else {
        this.$router.push({ name: "NuevaNotaPedido" });
      }
    },
    irDetalle(id) {
      if (this.obraId) {
        this.$router.push({ name: "NotaPedidoDetalleObra", params: { obraId: this.obraId, notaId: id } });
      } else {
        this.$router.push({ name: "NotaPedidoDetalle", params: { notaId: id } });
      }
    },
    irEditar(id) {
      if (this.obraId) {
        this.$router.push({ name: "EditarNotaPedidoObra", params: { obraId: this.obraId, notaId: id } });
      } else {
        this.$router.push({ name: "EditarNotaPedido", params: { notaId: id } });
      }
    },
  },
  mounted() {
    this.cargarObras();
    this.cargarNotas();
  },
};
</script>
