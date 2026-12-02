<template>
  <!-- Cargar a mano, o corregir, lo que cotizó un proveedor: los precios de
       cada renglón y las condiciones (lo que leyó la IA es una propuesta).
       Un solo interruptor dice si los importes que se escriben llevan IVA o no:
       el servidor los guarda con el mismo criterio para todos. -->
  <div class="modal-backdrop" @click.self="$emit('cerrar')">
    <div class="modal-box caja">
      <div class="modal-header">
        <span>{{ cot ? `${cot.proveedor?.nombre} · ${cot.subnota?.codigo}` : "Cotización" }}</span>
        <button class="modal-close" type="button" @click="$emit('cerrar')">✕</button>
      </div>
      <div class="modal-body">
        <div v-if="cargando" class="centro"><i class="fas fa-spinner fa-spin"></i></div>
        <template v-else-if="cot">
          <p v-if="cot.lectura_modelo" class="ia">
            <i class="fas fa-robot"></i> Lo leyó la IA ({{ cot.lectura_modelo }}, confianza {{ cot.lectura_confianza || "—" }}).
            Revisalo y corregí lo que haga falta.
          </p>

          <div class="iva">
            <span>Los importes que escribo son</span>
            <label><input type="radio" :value="true" v-model="conIva" @change="cambiarIva(true)" /> con IVA</label>
            <label><input type="radio" :value="false" v-model="conIva" @change="cambiarIva(false)" /> sin IVA</label>
          </div>

          <h4>Precio de cada material</h4>
          <div class="renglones">
            <div v-for="r in renglones" :key="r.id" class="renglon">
              <div class="desc">{{ r.descripcion }} <small>{{ fmtCantidad(r.cantidad) }} {{ r.unidad }}</small></div>
              <label class="campo">
                <span>Precio por {{ r.unidad }}</span>
                <input type="number" min="0" step="0.01" v-model="r.precio" placeholder="sin cotizar" inputmode="decimal" />
              </label>
              <div class="total">{{ r.precio === "" || r.precio === null ? "—" : plata(Number(r.precio) * Number(r.cantidad)) }}</div>
            </div>
          </div>

          <h4>Condiciones</h4>
          <div class="grilla">
            <label class="campo"><span>Total de lista</span><input type="number" min="0" step="0.01" v-model="f.total_lista" inputmode="decimal" /></label>
            <label class="campo"><span>Descuento %</span><input type="number" min="0" max="99" step="0.01" v-model="f.descuento_porcentaje" inputmode="decimal" /></label>
            <label class="campo"><span>Descuento $</span><input type="number" min="0" step="0.01" v-model="f.descuento_monto" inputmode="decimal" /></label>
            <label class="campo destacado"><span>Total final (lo que se paga)</span><input type="number" min="0" step="0.01" v-model="f.total_final" inputmode="decimal" /></label>
            <label class="campo"><span>Forma de pago</span><input type="text" v-model="f.forma_pago" placeholder="Contado, cheque a 30 días..." /></label>
            <label class="campo"><span>Plazo de entrega</span><input type="text" v-model="f.plazo_entrega" placeholder="48 hs, inmediata..." /></label>
            <label class="campo"><span>Validez de la oferta</span><input type="text" v-model="f.validez" placeholder="7 días..." /></label>
            <label class="campo"><span>Flete</span>
              <select v-model="f.flete"><option value="">—</option><option v-for="(t, k) in FLETES" :key="k" :value="k">{{ t }}</option></select>
            </label>
            <label v-if="f.flete === 'aparte'" class="campo"><span>Cuánto cobra el flete</span><input type="number" min="0" step="0.01" v-model="f.flete_monto" inputmode="decimal" /></label>
            <label class="campo"><span>IVA</span>
              <select v-model="f.iva_condicion"><option value="">—</option><option v-for="(t, k) in IVAS" :key="k" :value="k">{{ t }}</option></select>
            </label>
          </div>
          <label class="campo"><span>Observaciones</span><textarea v-model="f.observaciones" rows="3"></textarea></label>
          <p class="ayuda">Si dio un total final (por ejemplo "con el descuento te queda en $X"), se compara ese. Si no, la suma de los renglones menos el descuento.</p>

          <div class="acciones">
            <button class="btn-action btn-create-obra" type="button" :disabled="guardando" @click="guardar">
              <i :class="['fas', guardando ? 'fa-spinner fa-spin' : 'fa-save']"></i> Guardar
            </button>
            <button class="btn-action gris" type="button" @click="$emit('cerrar')">Cancelar</button>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { plata, cantidad, mensajeDe, FLETES, IVAS } from "../utils/estados.js";

const IMPORTES = ["total_lista", "descuento_monto", "total_final"];
const r2 = (n) => Math.round(n * 100) / 100;
const vacio = (v) => v === "" || v === null || v === undefined;

export default {
  name: "EditorCotizacion",
  props: { cotizacionId: { type: [Number, String], required: true } },
  emits: ["cerrar", "guardado"],
  setup() { return { toast: useToast(), FLETES, IVAS }; },
  data() {
    return { cargando: true, guardando: false, cot: null, renglones: [], conIva: true, f: {} };
  },
  computed: {
    factor() { return 1 + Number(this.cot?.porcentaje_iva ?? 21) / 100; },
  },
  methods: {
    plata, fmtCantidad: cantidad,
    async cargar() {
      this.cargando = true;
      try {
        const { data } = await api.get(`/cotizaciones/${this.cotizacionId}`);
        this.cot = data;
        // Como se guardan: precios sin IVA, totales con IVA. Se muestran en lo
        // que diga el interruptor (de entrada, como cotiza el proveedor).
        this.conIva = data.iva_condicion !== "discriminado";
        const precioDe = (id) => data.items?.find((i) => Number(i.nota_pedido_item_id) === id);
        this.renglones = (data.renglones || []).map((r) => {
          const p = precioDe(r.id);
          return { ...r, precio: p ? r2(Number(p.precio_unitario) * (this.conIva ? this.factor : 1)) : "" };
        });
        const total = (k) => (vacio(data[k]) ? "" : r2(Number(data[k]) / (this.conIva ? 1 : this.factor)));
        this.f = {
          total_lista: total("total_lista"), descuento_monto: total("descuento_monto"), total_final: total("total_final"),
          descuento_porcentaje: vacio(data.descuento_porcentaje) ? "" : Number(data.descuento_porcentaje),
          forma_pago: data.forma_pago || "", plazo_entrega: data.plazo_entrega || "", validez: data.validez || "",
          flete: data.flete || "", flete_monto: vacio(data.flete_monto) ? "" : Number(data.flete_monto),
          iva_condicion: data.iva_condicion || "", observaciones: data.observaciones || "",
        };
      } catch (err) {
        this.toast.error(mensajeDe(err, "No se pudo abrir la cotización."));
        this.$emit("cerrar");
      } finally { this.cargando = false; }
    },
    // Al cambiar el interruptor, los números ya escritos se pasan al otro criterio.
    cambiarIva(conIva) {
      const k = conIva ? this.factor : 1 / this.factor;
      for (const r of this.renglones) if (!vacio(r.precio)) r.precio = r2(Number(r.precio) * k);
      for (const c of IMPORTES) if (!vacio(this.f[c])) this.f[c] = r2(Number(this.f[c]) * k);
    },
    async guardar() {
      this.guardando = true;
      try {
        const cuerpo = {
          ...this.f,
          importes_con_iva: this.conIva,
          items: this.renglones.filter((r) => !vacio(r.precio)).map((r) => ({ nota_pedido_item_id: r.id, precio_unitario: Number(r.precio) })),
        };
        await api.put(`/cotizaciones/${this.cotizacionId}`, cuerpo);
        this.toast.success("Cotización guardada.");
        this.$emit("guardado");
      } catch (err) {
        this.toast.error(mensajeDe(err, "No se pudo guardar."));
      } finally { this.guardando = false; }
    },
  },
  mounted() { this.cargar(); },
};
</script>

<style scoped>
.caja { max-width: 760px; }
.centro { text-align: center; padding: 30px; }
.ia { background: rgba(99, 102, 241, 0.08); color: #4338ca; border-radius: 8px; padding: 8px 12px; font-size: 0.85rem; margin-top: 0; }
.iva { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; background: var(--color-surface-2); border-radius: 8px; padding: 8px 12px; font-size: 0.9rem; font-weight: 600; }
.iva label { display: flex; gap: 4px; align-items: center; font-weight: 500; cursor: pointer; }
h4 { color: var(--color-accent); margin: 16px 0 8px; font-size: 0.95rem; }
.renglones { display: grid; gap: 8px; }
.renglon { display: grid; grid-template-columns: 1fr 170px 110px; gap: 10px; align-items: end; padding: 8px; border: 1px solid var(--color-surface-2); border-radius: 8px; }
.desc { font-weight: 600; font-size: 0.9rem; }
.desc small { display: block; font-weight: 400; color: var(--color-text-muted); }
.total { text-align: right; font-weight: 700; color: var(--color-accent); font-size: 0.9rem; padding-bottom: 8px; }
.grilla { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
.campo { display: flex; flex-direction: column; gap: 4px; font-size: 0.82rem; font-weight: 600; color: var(--color-text); margin-bottom: 8px; }
.campo input, .campo select, .campo textarea { padding: 8px 10px; border: 1.5px solid var(--color-surface-2); border-radius: 8px; font-size: 0.92rem; font-family: inherit; background: #fff; }
.destacado input { border-color: var(--color-accent); font-weight: 700; }
.ayuda { font-size: 0.8rem; color: var(--color-text-muted); }
.acciones { display: flex; gap: 10px; flex-wrap: wrap; }
.acciones .btn-action { flex: 1; min-width: 140px; }
.gris { background: #6b7280; }
@media (max-width: 600px) {
  .renglon { grid-template-columns: 1fr 1fr; }
  .desc { grid-column: 1 / -1; }
}
</style>
