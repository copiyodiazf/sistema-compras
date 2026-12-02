<template>
  <div>
    <div class="card">
      <div class="card-title" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <span>📊 Cuadro Comparativo — Nota N° {{ cuadro?.numero }}</span>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button class="btn-action btn-info" style="padding:7px 14px; font-size:0.85rem;" @click="exportarExcel">
            <i class="fas fa-file-excel"></i> Exportar Excel
          </button>
          <button class="btn-action" style="background:#6b7280;" @click="$router.push({ name: 'NotaPedidoDetalle', params: { notaId } })">
            ← Volver
          </button>
        </div>
      </div>

      <div v-if="loading" style="text-align:center; padding:40px;">
        <i class="fas fa-spinner fa-spin fa-2x"></i>
      </div>

      <template v-else-if="cuadro">
        <div v-if="cuadro.proveedores.length === 0" style="text-align:center; color:var(--color-text-muted); padding:40px;">
          No hay cotizaciones recibidas para esta nota de pedido.
          <br><br>
          <button class="btn-action btn-proveedores" @click="$router.push({ name: 'CotizarNota', params: { notaId } })">
            <i class="fas fa-dollar-sign"></i> Cargar cotizaciones
          </button>
        </div>

        <div v-else style="overflow-x:auto;">
          <table id="tabla-comparativo-export" class="tabla-comparativo">
            <thead>
              <tr>
                <th class="th-item">Rubro</th>
                <th class="th-item">Material</th>
                <th class="th-item">Cant.</th>
                <th v-for="prov in cuadro.proveedores" :key="prov.id" class="th-proveedor">
                  {{ prov.nombre }}
                  <div v-if="adjudicados.has(prov.id)" style="font-size:0.7rem; color:#4ade80; margin-top:2px;">✓ ADJUDICADO</div>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in cuadro.cuadro" :key="item.item_id">
                <td class="td-rubro">
                  <span class="badge badge-gray">{{ item.rubro }}</span>
                </td>
                <td class="td-desc">{{ item.descripcion }}</td>
                <td class="td-cant">{{ item.cantidad }} {{ item.unidad }}</td>
                <td v-for="precio in item.precios" :key="precio.proveedor_id" class="td-precio">
                  <div v-if="precio.precio_unitario !== null" :class="['precio-cell', { 'precio-minimo': precio.es_minimo }]">
                    <div class="precio-unit">{{ formatMonto(precio.precio_unitario) }}</div>
                    <div class="precio-total">Total: {{ formatMonto(precio.total) }}</div>
                    <div v-if="precio.es_minimo" class="minimo-tag">✓ Menor precio</div>
                    <div v-if="precio.adjudicada" class="minimo-tag">✓ Adjudicado</div>
                    <div v-if="precio.fuente === 'automatica'" class="auto-tag">🤖 Auto</div>
                  </div>
                  <div v-else class="precio-sin">—</div>
                </td>
              </tr>
            </tbody>
            <tfoot>
              <tr class="fila-total">
                <td colspan="3"><strong>Total cotizado</strong></td>
                <td v-for="prov in cuadro.proveedores" :key="'total-'+prov.id" class="td-precio" style="text-align:center;">
                  <div style="font-weight:800; font-size:0.95rem; color:var(--color-accent);">
                    {{ formatMonto(totalPorProveedor(prov.id)) }}
                  </div>
                  <div v-if="authStore.canEnterCotizaciones" style="margin-top:6px;">
                    <button
                      v-if="!adjudicados.has(prov.id)"
                      class="btn-adjudicar"
                      @click="adjudicar(prov.id)"
                      :disabled="loadingAdjudicar"
                      title="Le compra todos los rubros en que cotizó. Para adjudicar un solo rubro, usá Cuadros comparativos."
                    >
                      ✓ Adjudicar
                    </button>
                    <span v-else class="badge badge-green" style="font-size:0.72rem; padding:4px 10px;">Adjudicado</span>
                  </div>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </template>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";
import { descargarCuadroComparativo } from "../utils/cuadroComparativoExcel.js";

export default {
  name: "CuadroComparativoView",
  props: ["notaId"],
  setup() { return { toast: useToast(), authStore: useAuthStore() }; },
  data() {
    return {
      cuadro: null,
      loading: true,
      loadingAdjudicar: false,
    };
  },
  computed: {
    // Cada rubro se adjudica por separado (models/Adjudicacion.js del
    // servidor): puede haber un proveedor adjudicado por rubro.
    adjudicados() {
      return new Set((this.cuadro?.cuadro || []).flatMap((item) => item.precios.filter((p) => p.adjudicada).map((p) => p.proveedor_id)));
    },
  },
  methods: {
    formatMonto(v) {
      if (v === null || v === undefined) return "—";
      return `$${Number(v).toLocaleString("es-AR", { minimumFractionDigits: 2 })}`;
    },
    totalPorProveedor(proveedorId) {
      if (!this.cuadro?.cuadro) return 0;
      return this.cuadro.cuadro.reduce((sum, item) => {
        const p = item.precios.find((p) => p.proveedor_id === proveedorId);
        return sum + (p?.total || 0);
      }, 0);
    },
    async cargarCuadro() {
      this.loading = true;
      try {
        const res = await api.get(`/cotizaciones/nota/${this.notaId}/cuadro`);
        this.cuadro = res.data;
      } catch { this.toast.error("Error al cargar el cuadro comparativo."); }
      finally { this.loading = false; }
    },
    async adjudicar(proveedorId) {
      if (!confirm("¿Adjudicar a este proveedor todos los rubros en que cotizó?")) return;
      let cotizacionId = null;
      for (const item of this.cuadro?.cuadro || []) {
        const p = item.precios.find((p) => p.proveedor_id === proveedorId);
        if (p?.cotizacion_id) { cotizacionId = p.cotizacion_id; break; }
      }
      if (!cotizacionId) { this.toast.warning("No se encontró la cotización."); return; }
      this.loadingAdjudicar = true;
      try {
        const { data } = await api.put(`/cotizaciones/${cotizacionId}/adjudicar`, {});
        this.toast.success(data?.message || "Adjudicación guardada.");
        await this.cargarCuadro();
      } catch (err) { this.toast.error(err.response?.data?.message || "Error al adjudicar."); }
      finally { this.loadingAdjudicar = false; }
    },
    // Un Excel de verdad, con el logo y los colores de la empresa
    // (utils/cuadroComparativoExcel.js), no la tabla de la pantalla.
    async exportarExcel() {
      if (!this.cuadro?.proveedores?.length) { this.toast.info("Todavía no hay cotizaciones para comparar."); return; }
      try { await descargarCuadroComparativo(this.cuadro, this.adjudicados); }
      catch { this.toast.error("No se pudo armar el Excel."); }
    },
  },
  mounted() { this.cargarCuadro(); },
};
</script>

<style scoped>
.tabla-comparativo {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.88rem;
}
.tabla-comparativo th, .tabla-comparativo td {
  border: 1px solid rgba(var(--accent-rgb),0.15);
  padding: 8px 12px;
  vertical-align: middle;
}
.th-item {
  background: var(--color-accent);
  color: #fff;
  font-weight: 600;
  white-space: nowrap;
  min-width: 100px;
}
.th-proveedor {
  background: #1e3a8a;
  color: #fff;
  font-weight: 600;
  text-align: center;
  min-width: 150px;
}
.td-rubro { white-space: nowrap; }
.td-desc { max-width: 240px; }
.td-cant { white-space: nowrap; text-align: center; }
.td-precio { text-align: center; padding: 6px; }
.precio-cell {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  border-radius: 6px;
  padding: 6px 8px;
}
.precio-minimo {
  background: rgba(21, 128, 61, 0.12);
  border: 1px solid rgba(21, 128, 61, 0.3);
}
.precio-unit { font-weight: 700; font-size: 0.95rem; }
.precio-minimo .precio-unit { color: var(--color-green); }
.precio-total { font-size: 0.78rem; color: var(--color-text-muted); }
.minimo-tag { font-size: 0.72rem; color: var(--color-green); font-weight: 700; margin-top: 2px; }
.auto-tag {
  font-size: 0.68rem;
  color: #6366f1;
  background: rgba(99,102,241,0.1);
  padding: 1px 6px;
  border-radius: 10px;
  margin-top: 2px;
}
.precio-sin { color: var(--color-text-muted); font-size: 0.9rem; }
.fila-total { background: rgba(var(--accent-rgb),0.05); }
.btn-adjudicar {
  padding: 4px 12px;
  background: #15803d;
  color: #fff;
  border: none;
  border-radius: 6px;
  font-size: 0.78rem;
  font-weight: 700;
  cursor: pointer;
  transition: filter 0.15s;
}
.btn-adjudicar:hover { filter: brightness(1.12); }
.btn-adjudicar:disabled { opacity: 0.6; cursor: not-allowed; }
</style>
