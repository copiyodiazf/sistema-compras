<template>
  <!-- Los cuadros comparativos de una nota: arriba el resumen (cada subnota con
       su ganador y el total), y un cuadro por subnota: los materiales contra
       sus proveedores y, por proveedor, las condiciones y el total final con
       el que se compara (todo con IVA). Compras corrige lo que leyó la IA,
       pide mejora y adjudica. -->
  <div>
    <div class="card no-print" style="margin-bottom:16px;">
      <div class="card-title cabeza">
        <span>📊 Cuadros comparativos — Nota N° {{ datos?.nota?.numero }}</span>
        <div class="botones">
          <button v-if="authStore.canEnterCotizaciones" class="btn-action btn-proveedores" @click="irA('PedidosNota')"><i class="fab fa-whatsapp"></i> Pedidos</button>
          <button class="btn-action btn-info" @click="imprimir"><i class="fas fa-print"></i> Imprimir</button>
          <button class="btn-action gris" @click="irA('NotaPedidoDetalle')">← Volver a la nota</button>
        </div>
      </div>
      <p v-if="datos" class="sub">{{ datos.nota.obra }} · <span :class="['badge', estadoNota(datos.nota.estado).clase]">{{ estadoNota(datos.nota.estado).texto }}</span></p>
    </div>

    <div v-if="loading" style="text-align:center; padding:40px;"><i class="fas fa-spinner fa-spin fa-2x"></i></div>

    <template v-else-if="datos">
      <EncabezadoImpreso :titulo="`Cuadro comparativo · Nota N° ${datos.nota.numero}`" :subtitulo="datos.nota.obra" />

      <!-- Resumen de la nota -->
      <div class="card resumen">
        <div class="card-title">Resumen de la nota</div>
        <p v-if="!datos.subnotas.length" class="muted">La nota no tiene subnotas.</p>
        <div v-else class="tabla-scroll">
          <table class="tabla">
            <thead><tr><th>Subnota</th><th>Ganador</th><th class="der">Total (con IVA)</th></tr></thead>
            <tbody>
              <tr v-for="f in datos.resumen.subnotas" :key="f.subnota_id">
                <td><span class="codigo">{{ f.codigo }}</span> {{ f.nombre }}<div class="muted">{{ f.respondieron }} de {{ f.proveedores }} contestaron</div></td>
                <td>
                  <template v-if="f.ganador">
                    {{ f.ganador }}
                    <span v-if="f.adjudicada" class="badge badge-green">Adjudicada</span>
                    <span v-else class="badge badge-blue">Mejor hasta ahora</span>
                  </template>
                  <span v-else class="muted">Sin respuestas</span>
                </td>
                <td class="der">{{ plata(f.total) }}</td>
              </tr>
            </tbody>
            <tfoot>
              <tr><td colspan="2"><strong>Total de la nota</strong> <span class="muted">(con los ganadores de hoy)</span></td><td class="der"><strong>{{ plata(datos.resumen.total_nota) }}</strong></td></tr>
              <tr v-if="datos.resumen.total_adjudicado"><td colspan="2">Adjudicado</td><td class="der">{{ plata(datos.resumen.total_adjudicado) }}</td></tr>
            </tfoot>
          </table>
        </div>
      </div>

      <!-- Un cuadro por subnota -->
      <div v-for="s in datos.subnotas" :key="s.id" class="card subnota">
        <div class="sub-cabeza">
          <span class="codigo">{{ s.codigo }}</span>
          <strong>{{ s.nombre }}</strong>
          <span v-if="s.adjudicada_cotizacion_id" class="badge badge-green">Adjudicada</span>
          <span class="muted">{{ s.respondieron }} de {{ s.proveedores.length }} contestaron</span>
          <button class="btn-sm btn-edit no-print empuje" :disabled="!conRespuesta(s).length" @click="excel(s)"><i class="fas fa-file-excel"></i> Excel</button>
        </div>

        <p v-if="!conRespuesta(s).length" class="muted">Todavía no contestó nadie. Los pedidos se ven en "Pedidos".</p>

        <template v-else>
          <div class="tabla-scroll">
            <table class="tabla matriz">
              <thead>
                <tr>
                  <th>Material</th><th>Cant.</th>
                  <th v-for="p in conRespuesta(s)" :key="p.cotizacion_id" class="prov">{{ p.nombre }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in s.renglones" :key="r.id">
                  <td>{{ r.descripcion }}</td>
                  <td class="nw">{{ cantidad(r.cantidad) }} {{ r.unidad }}</td>
                  <td v-for="p in conRespuesta(s)" :key="p.cotizacion_id" :class="['celda', { mejor: precioDe(r, p)?.es_mejor && r.precios.length > 1 }]">
                    <template v-if="precioDe(r, p)">
                      <div class="unit">{{ plata(precioDe(r, p).precio_unitario) }} <small>s/IVA</small></div>
                      <div class="muted">total {{ plata(precioDe(r, p).total) }}</div>
                    </template>
                    <span v-else class="muted">—</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="nota-mejor">En verde, el menor precio de cada material. Gana el menor <strong>total final</strong> (con IVA) entre los que cotizaron todo.</p>
        </template>

        <div class="provs">
          <div v-for="p in s.proveedores" :key="p.cotizacion_id" :class="['prov-card', { ganador: p.adjudicada, sugerido: p.es_mejor && !s.adjudicada_cotizacion_id }]">
            <div class="prov-cabeza">
              <strong>{{ p.nombre }}</strong>
              <span v-if="p.adjudicada" class="badge badge-green">Adjudicada</span>
              <span v-else-if="p.es_mejor" class="badge badge-blue">El mejor</span>
              <span v-else :class="['badge', estadoCotizacion(p.estado).clase]">{{ estadoCotizacion(p.estado).texto }}</span>
            </div>
            <template v-if="['recibida', 'recotizando', 'adjudicada'].includes(p.estado) || p.historial.length">
              <div class="total-grande">{{ plata(p.para_comparar) }}</div>
              <div class="muted criterio">{{ p.criterio ? `Se compara ${p.criterio}` : "Sin total para comparar" }}</div>
              <div v-if="p.cambio" :class="['ronda', { bajo: p.cambio.ahora !== null && p.cambio.antes !== null && p.cambio.ahora < p.cambio.antes }]">{{ textoRonda(p.cambio) }}</div>
              <dl class="datos">
                <dt>Renglones (con IVA)</dt><dd>{{ plata(p.suma_renglones_con_iva) }} <small v-if="!p.completa && p.renglones_cotizados" class="mal">cotizó {{ p.renglones_cotizados }} de {{ p.renglones_total }}</small></dd>
                <dt>Total de lista</dt><dd>{{ plata(p.total_lista) }}</dd>
                <dt>Descuento</dt><dd>{{ p.descuento_porcentaje ? `${p.descuento_porcentaje}%` : "" }}{{ p.descuento_porcentaje && p.descuento_monto ? " · " : "" }}{{ p.descuento_monto ? plata(p.descuento_monto) : "" }}{{ !p.descuento_porcentaje && !p.descuento_monto ? "—" : "" }}</dd>
                <dt>Total final</dt><dd><strong>{{ plata(p.total_final) }}</strong></dd>
                <dt>Forma de pago</dt><dd>{{ p.forma_pago || "—" }}</dd>
                <dt>Entrega</dt><dd>{{ p.plazo_entrega || "—" }}</dd>
                <dt>Flete</dt><dd>{{ FLETES[p.flete] || "—" }}{{ p.flete === 'aparte' && p.flete_monto ? ` (${plata(p.flete_monto)})` : "" }}</dd>
                <dt>Validez</dt><dd>{{ p.validez || "—" }}</dd>
                <dt>IVA</dt><dd>{{ IVAS[p.iva_condicion] || "—" }}</dd>
              </dl>
              <div v-if="p.lectura_modelo" class="lectura" :title="p.lectura_motivo || ''">
                <i class="fas fa-robot"></i> Leído con {{ p.lectura_modelo }} · confianza <span :class="['conf', `conf-${p.lectura_confianza}`]">{{ p.lectura_confianza || "—" }}</span>
                <div v-if="p.lectura_motivo" class="muted">{{ p.lectura_motivo }}</div>
              </div>
              <details v-if="p.observaciones" class="obs"><summary>Observaciones</summary><p>{{ p.observaciones }}</p></details>
              <details v-if="p.historial.length" class="obs">
                <summary>Rondas anteriores ({{ p.historial.length }})</summary>
                <div v-for="h in p.historial" :key="h.ronda" class="hist">
                  <strong>Ronda {{ h.ronda }}</strong> · {{ fecha(h.fecha) }} · {{ plata(h.para_comparar) }}
                  <span v-if="h.forma_pago" class="muted">· {{ h.forma_pago }}</span>
                  <div v-if="h.mejora_pedida" class="muted">Se le pidió: “{{ h.mejora_pedida.texto }}”</div>
                </div>
              </details>
            </template>
            <p v-else class="muted">{{ p.estado === 'pendiente' ? 'Esperando su respuesta.' : 'Todavía no se le mandó.' }}</p>

            <div v-if="authStore.canEnterCotizaciones" class="prov-botones no-print">
              <button v-if="p.estado !== 'por_enviar'" class="btn-sm btn-edit" @click="editando = p.cotizacion_id"><i class="fas fa-pen"></i> {{ p.estado === 'pendiente' ? 'Cargar' : 'Corregir' }}</button>
              <button v-if="p.estado === 'recibida' && datos.nota.estado === 'en_cotizacion'" class="btn-sm btn-edit" @click="mejora = p"><i class="fas fa-arrow-trend-down"></i> Pedir mejora</button>
              <button v-if="!p.adjudicada && ['recibida', 'recotizando', 'adjudicada'].includes(p.estado) && p.para_comparar !== null" class="btn-adjudicar" :disabled="ocupado" @click="adjudicar(s, p)">✓ Adjudicar</button>
            </div>
          </div>
        </div>
      </div>
    </template>

    <EditorCotizacion v-if="editando" :cotizacion-id="editando" @cerrar="editando = null" @guardado="editando = null; cargar()" />
    <PedirMejora v-if="mejora" :cotizacion-id="mejora.cotizacion_id" :proveedor="mejora.nombre" :ronda="mejora.ronda" @cerrar="mejora = null" @enviado="alPedirMejora" />
    <EnvioAMano v-if="aMano" :pedido="aMano" @cerrar="aMano = null" @hecho="aMano = null; cargar()" />
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";
import EncabezadoImpreso from "../components/EncabezadoImpreso.vue";
import EditorCotizacion from "../components/EditorCotizacion.vue";
import PedirMejora from "../components/PedirMejora.vue";
import EnvioAMano from "../components/EnvioAMano.vue";
import { descargarCuadroComparativo } from "../utils/cuadroComparativoExcel.js";
import { imprimirApaisado } from "../utils/impresion.js";
import { estadoNota, estadoCotizacion, plata, cantidad, fecha, textoRonda, mensajeDe, FLETES, IVAS } from "../utils/estados.js";

const CON_RESPUESTA = ["recibida", "recotizando", "adjudicada"];

export default {
  name: "CuadroComparativoView",
  components: { EncabezadoImpreso, EditorCotizacion, PedirMejora, EnvioAMano },
  props: ["notaId", "obraId"],
  setup() { return { toast: useToast(), authStore: useAuthStore(), FLETES, IVAS }; },
  data() { return { datos: null, loading: true, ocupado: false, editando: null, mejora: null, aMano: null }; },
  watch: { notaId() { this.cargar(); } },
  methods: {
    estadoNota, estadoCotizacion, plata, cantidad, fecha, textoRonda,
    conRespuesta: (s) => s.proveedores.filter((p) => CON_RESPUESTA.includes(p.estado) || p.historial.length),
    precioDe: (r, p) => r.precios.find((x) => x.cotizacion_id === p.cotizacion_id) || null,
    async cargar() {
      try {
        const { data } = await api.get(`/cotizaciones/nota/${this.notaId}/cuadros`);
        this.datos = data;
      } catch (err) {
        this.toast.error(mensajeDe(err, "No se pudo armar el cuadro comparativo."));
      } finally { this.loading = false; }
    },
    async adjudicar(s, p) {
      const otro = s.proveedores.find((x) => x.adjudicada);
      if (!confirm(`¿Adjudicar ${s.codigo} (${s.nombre}) a ${p.nombre} por ${plata(p.para_comparar)}?${otro ? `\nHoy está adjudicada a ${otro.nombre}.` : ""}`)) return;
      this.ocupado = true;
      try {
        const { data } = await api.put(`/cotizaciones/${p.cotizacion_id}/adjudicar`);
        this.toast.success(data?.message || "Adjudicada.", { timeout: data?.cerrada ? 8000 : 4000 });
        await this.cargar();
      } catch (err) { this.toast.error(mensajeDe(err, "No se pudo adjudicar.")); }
      finally { this.ocupado = false; }
    },
    async alPedirMejora(data) {
      const p = this.mejora;
      const s = this.datos.subnotas.find((x) => x.proveedores.some((y) => y.cotizacion_id === p.cotizacion_id));
      this.mejora = null;
      if (data?.envio && data.envio.resultado !== "enviado") {
        this.aMano = { cotizacion_id: p.cotizacion_id, proveedor: p.nombre, codigo: s?.codigo, tipo: "mejora", ...data.envio };
      }
      await this.cargar();
    },
    // El Excel de una subnota, con el logo de la empresa (utils/cuadroComparativoExcel.js).
    async excel(s) {
      const provs = this.conRespuesta(s);
      try {
        await descargarCuadroComparativo({
          numero: s.codigo,
          subtitulo: s.nombre,
          proveedores: provs.map((p) => ({ id: p.cotizacion_id, nombre: p.nombre })),
          cuadro: s.renglones.map((r) => ({
            rubro: s.nombre, descripcion: r.descripcion, cantidad: r.cantidad, unidad: r.unidad,
            precios: r.precios.map((x) => ({ proveedor_id: x.cotizacion_id, precio_unitario: x.precio_unitario, total: x.total, es_minimo: x.es_mejor })),
          })),
          pie: [
            { titulo: "Total final (con IVA)", valores: provs.map((p) => p.total_final), dinero: true },
            { titulo: "Se compara (con IVA)", valores: provs.map((p) => p.para_comparar), dinero: true },
            { titulo: "Forma de pago", valores: provs.map((p) => p.forma_pago || "") },
            { titulo: "Entrega", valores: provs.map((p) => p.plazo_entrega || "") },
          ],
        }, new Set(provs.filter((p) => p.adjudicada).map((p) => p.cotizacion_id)));
      } catch { this.toast.error("No se pudo armar el Excel."); }
    },
    imprimir() { imprimirApaisado(); },
    irA(nombre) {
      this.$router.push({ name: this.obraId ? `${nombre}Obra` : nombre, params: { notaId: this.notaId, ...(this.obraId ? { obraId: this.obraId } : {}) } });
    },
  },
  mounted() { this.cargar(); },
};
</script>

<style scoped>
.cabeza { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; }
.botones { display: flex; gap: 8px; flex-wrap: wrap; }
.sub { margin: 0; color: var(--color-text-muted); font-size: 0.9rem; }
.muted { color: var(--color-text-muted); font-size: 0.82rem; }
.mal { color: #b91c1c; }
.codigo { font-weight: 800; font-size: 0.75rem; color: #fff; background: var(--color-accent); border-radius: 6px; padding: 2px 7px; white-space: nowrap; }
.resumen, .subnota { margin-bottom: 16px; padding: 14px; }
.tabla-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; }
.tabla { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
.tabla th, .tabla td { border-bottom: 1px solid var(--color-surface-2); padding: 8px 10px; vertical-align: top; text-align: left; }
.tabla thead th { background: var(--color-accent); color: #fff; font-weight: 600; }
.tabla tfoot td { background: rgba(var(--accent-rgb), 0.05); }
.der { text-align: right !important; white-space: nowrap; }
.nw { white-space: nowrap; }
.sub-cabeza { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.empuje { margin-left: auto; }
.matriz .prov { text-align: center; min-width: 130px; }
.celda { text-align: center; }
.celda .unit { font-weight: 700; }
.celda small { font-weight: 400; color: var(--color-text-muted); }
.mejor { background: rgba(21, 128, 61, 0.12); }
.mejor .unit { color: var(--color-green); }
.nota-mejor { font-size: 0.78rem; color: var(--color-text-muted); margin: 6px 0 12px; }
.provs { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 12px; }
.prov-card { border: 1.5px solid var(--color-surface-2); border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 6px; background: var(--color-surface); }
.prov-card.sugerido { border-color: var(--color-blue); }
.prov-card.ganador { border-color: var(--color-green); box-shadow: 0 0 0 2px rgba(21, 128, 61, 0.15); }
.prov-cabeza { display: flex; justify-content: space-between; gap: 8px; align-items: center; flex-wrap: wrap; }
.total-grande { font-size: 1.35rem; font-weight: 800; color: var(--color-accent); }
.criterio { margin-top: -4px; }
.ronda { font-size: 0.82rem; font-weight: 700; color: #b45309; }
.ronda.bajo { color: var(--color-green); }
.datos { display: grid; grid-template-columns: auto 1fr; gap: 3px 10px; margin: 4px 0; font-size: 0.84rem; }
.datos dt { color: var(--color-text-muted); }
.datos dd { margin: 0; text-align: right; }
.lectura { font-size: 0.8rem; color: #4338ca; background: rgba(99, 102, 241, 0.07); border-radius: 8px; padding: 6px 8px; }
.conf { font-weight: 700; }
.conf-alta { color: #15803d; } .conf-media { color: #b45309; } .conf-baja { color: #dc2626; }
.obs summary { cursor: pointer; font-size: 0.82rem; color: var(--color-accent); font-weight: 600; }
.obs p { white-space: pre-wrap; font-size: 0.82rem; margin: 4px 0; }
.hist { font-size: 0.82rem; padding: 4px 0; border-bottom: 1px dashed var(--color-surface-2); }
.prov-botones { display: flex; gap: 6px; flex-wrap: wrap; margin-top: auto; padding-top: 6px; }
.btn-adjudicar { padding: 5px 12px; background: #15803d; color: #fff; border: none; border-radius: 6px; font-size: 0.8rem; font-weight: 700; cursor: pointer; }
.btn-adjudicar:disabled { opacity: 0.6; cursor: not-allowed; }
.gris { background: #6b7280; }
@media print {
  .no-print { display: none !important; }
  .card { box-shadow: none !important; border: none !important; }
  .tabla thead th { background: var(--color-accent) !important; color: #fff !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .mejor { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .obs[open] p, .obs p { display: block; }
  .subnota { page-break-inside: avoid; }
}
</style>
