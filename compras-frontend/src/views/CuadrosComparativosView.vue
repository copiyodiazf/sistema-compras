<template>
  <!-- La bandeja de Compras (circuito nuevo, 02/12/2026): las notas que mandó un
       jefe de obra y esperan que Compras las autorice, las que están en
       cotización (cada subnota con cuántos contestaron y quién va ganando) y
       las cerradas. -->
  <div>
    <div class="card" style="margin-bottom:16px;">
      <div class="card-title cabeza">
        <span>📦 Compras — {{ obraId ? obraNombre : "todas las obras" }}</span>
        <button class="btn-sm btn-edit" :disabled="loading" @click="cargar"><i :class="['fas', loading ? 'fa-spinner fa-spin' : 'fa-rotate']"></i> Actualizar</button>
      </div>
      <p v-if="!loading && !notas.length" class="muted">No hay notas en Compras{{ obraId ? " para esta obra" : "" }}.</p>
    </div>

    <div v-if="loading && !notas.length" style="text-align:center; padding:40px;"><i class="fas fa-spinner fa-spin fa-2x"></i></div>

    <!-- Para autorizar -->
    <section v-if="paraAutorizar.length" class="seccion">
      <h3 class="titulo amarillo"><i class="fas fa-inbox"></i> Para revisar y autorizar ({{ paraAutorizar.length }})</h3>
      <div class="grilla">
        <div v-for="n in paraAutorizar" :key="n.id" class="card nota">
          <div class="nota-cabeza"><strong>N° {{ n.numero }}</strong><span class="badge badge-yellow">En Compras</span></div>
          <div class="muted">{{ n.obra }} · {{ fecha(n.fecha) }} · {{ n.renglones }} material(es)</div>
          <button v-if="authStore.canAutorizar" class="btn-action btn-create-obra ancho" @click="ir('NotaPedidoDetalle', n)"><i class="fas fa-layer-group"></i> Revisar y autorizar</button>
          <button v-else class="btn-action btn-info ancho" @click="ir('NotaPedidoDetalle', n)">Ver la nota</button>
        </div>
      </div>
    </section>

    <!-- En cotización -->
    <section v-if="enCotizacion.length" class="seccion">
      <h3 class="titulo azul"><i class="fas fa-scale-balanced"></i> En cotización ({{ enCotizacion.length }})</h3>
      <div v-for="n in enCotizacion" :key="n.id" class="card nota">
        <div class="nota-cabeza">
          <strong>N° {{ n.numero }}</strong>
          <span class="muted">{{ n.obra }}</span>
          <span class="empuje total">{{ plata(n.resumen.total_nota) }}</span>
        </div>
        <div class="chips">
          <div v-for="s in n.resumen.subnotas" :key="s.subnota_id" :class="['chip', { listo: s.adjudicada }]">
            <span class="codigo">{{ s.codigo }}</span>
            <span class="chip-nombre">{{ s.nombre }}</span>
            <span class="muted">{{ s.respondieron }}/{{ s.proveedores }} contestaron</span>
            <span v-if="s.ganador" class="chip-ganador">{{ s.adjudicada ? "✓" : "va ganando" }} {{ s.ganador }} · {{ plata(s.total) }}</span>
          </div>
        </div>
        <div class="botones">
          <button class="btn-action btn-admin" @click="ir('CuadroComparativo', n)"><i class="fas fa-table"></i> Cuadros</button>
          <button v-if="authStore.canEnterCotizaciones" class="btn-action btn-proveedores" @click="ir('PedidosNota', n)"><i class="fab fa-whatsapp"></i> Pedidos</button>
        </div>
      </div>
    </section>

    <!-- Cerradas -->
    <section v-if="cerradas.length" class="seccion">
      <details>
        <summary class="titulo verde"><i class="fas fa-circle-check"></i> Cerradas ({{ cerradas.length }})</summary>
        <div class="grilla">
          <div v-for="n in cerradas" :key="n.id" class="card nota">
            <div class="nota-cabeza"><strong>N° {{ n.numero }}</strong><span class="badge badge-green">Cerrada</span></div>
            <div class="muted">{{ n.obra }} · adjudicado {{ plata(n.resumen.total_adjudicado) }}</div>
            <button class="btn-action btn-info ancho" @click="ir('CuadroComparativo', n)">Ver cuadros</button>
          </div>
        </div>
      </details>
    </section>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";
import { plata, fecha, mensajeDe } from "../utils/estados.js";

export default {
  name: "CuadrosComparativosView",
  props: ["obraId"],
  setup() { return { toast: useToast(), authStore: useAuthStore() }; },
  data() { return { notas: [], loading: true }; },
  computed: {
    paraAutorizar() { return this.notas.filter((n) => n.estado === "enviada"); },
    enCotizacion() { return this.notas.filter((n) => n.estado === "en_cotizacion"); },
    cerradas() { return this.notas.filter((n) => n.estado === "cerrada"); },
    obraNombre() { return this.notas[0]?.obra || `la obra ${this.obraId}`; },
  },
  watch: { obraId() { this.cargar(); } },
  methods: {
    plata, fecha,
    async cargar() {
      this.loading = true;
      try {
        const { data } = await api.get("/cotizaciones/cuadros", { params: this.obraId ? { obra_id: this.obraId } : {} });
        this.notas = data || [];
      } catch (err) {
        this.toast.error(mensajeDe(err, "No se pudo cargar la bandeja de Compras."));
      } finally { this.loading = false; }
    },
    ir(nombre, n) {
      this.$router.push({ name: this.obraId ? `${nombre}Obra` : nombre, params: { notaId: n.id, ...(this.obraId ? { obraId: this.obraId } : {}) } });
    },
  },
  mounted() { this.cargar(); },
};
</script>

<style scoped>
.cabeza { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; }
.muted { color: var(--color-text-muted); font-size: 0.85rem; }
.seccion { margin-bottom: 20px; }
.titulo { font-size: 1rem; font-weight: 800; margin: 0 0 10px; display: flex; align-items: center; gap: 8px; cursor: default; }
summary.titulo { cursor: pointer; }
.amarillo { color: #b45309; } .azul { color: var(--color-blue); } .verde { color: #15803d; }
.grilla { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
.nota { padding: 14px; margin-bottom: 12px; display: flex; flex-direction: column; gap: 8px; }
.nota-cabeza { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.empuje { margin-left: auto; }
.total { font-weight: 800; color: var(--color-accent); }
.ancho { width: 100%; }
.chips { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px; }
.chip { border: 1px solid var(--color-surface-2); border-radius: 10px; padding: 8px 10px; display: flex; flex-direction: column; gap: 3px; }
.chip.listo { border-color: rgba(21, 128, 61, 0.4); background: rgba(21, 128, 61, 0.05); }
.chip-nombre { font-weight: 700; font-size: 0.9rem; }
.chip-ganador { font-size: 0.82rem; color: var(--color-accent); font-weight: 600; }
.codigo { align-self: flex-start; font-weight: 800; font-size: 0.72rem; color: #fff; background: var(--color-accent); border-radius: 6px; padding: 2px 7px; }
.botones { display: flex; gap: 8px; flex-wrap: wrap; }
</style>
