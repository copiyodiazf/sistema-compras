<template>
  <!-- Pedirle a un proveedor que mejore su precio. El texto viene armado y se
       puede cambiar; con la casilla, menciona el mejor total recibido sin
       decir de quién es. Lo que contestó hasta ahora queda en el historial. -->
  <div class="modal-backdrop" @click.self="$emit('cerrar')">
    <div class="modal-box caja">
      <div class="modal-header">
        <span>Pedir mejora · {{ proveedor }}</span>
        <button class="modal-close" type="button" @click="$emit('cerrar')">✕</button>
      </div>
      <div class="modal-body">
        <div v-if="cargando" class="centro"><i class="fas fa-spinner fa-spin"></i></div>
        <template v-else>
          <p class="dato">Su total hoy: <strong>{{ plata(sugerencia.propio_total) }}</strong>
            <template v-if="sugerencia.mejor_total"> · La mejor oferta de otro: <strong>{{ plata(sugerencia.mejor_total) }}</strong></template>
          </p>
          <label v-if="sugerencia.mejor_total" class="casilla">
            <input type="checkbox" v-model="conMejor" @change="armarTexto" />
            Decirle el mejor total recibido (sin nombrar al otro proveedor)
          </label>
          <label class="campo">
            <span>Mensaje para el proveedor</span>
            <textarea v-model="texto" rows="5"></textarea>
          </label>
          <p class="ayuda">Al mandarlo, lo que cotizó queda guardado como ronda {{ ronda }} y su respuesta nueva se lee igual que la primera.</p>
          <div class="acciones">
            <button class="btn-action btn-proveedores" type="button" :disabled="enviando || !texto.trim()" @click="enviar">
              <i :class="['fas', enviando ? 'fa-spinner fa-spin' : 'fa-paper-plane']"></i> Mandar el pedido de mejora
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
import { plata, mensajeDe } from "../utils/estados.js";

export default {
  name: "PedirMejora",
  props: {
    cotizacionId: { type: [Number, String], required: true },
    proveedor: { type: String, default: "" },
    ronda: { type: Number, default: 1 },
  },
  // enviado: { envio } — si quedó para mandar a mano, la pantalla abre el link.
  emits: ["cerrar", "enviado"],
  setup() { return { toast: useToast() }; },
  data() { return { cargando: true, enviando: false, sugerencia: {}, conMejor: true, texto: "" }; },
  methods: {
    plata,
    armarTexto() {
      this.texto = this.conMejor && this.sugerencia.mejor_total ? this.sugerencia.texto_con_mejor : this.sugerencia.texto_sin_mejor;
    },
    async cargar() {
      try {
        const { data } = await api.get(`/cotizaciones/${this.cotizacionId}/mejora`);
        this.sugerencia = data;
        this.conMejor = !!data.mejor_total;
        this.armarTexto();
      } catch (err) {
        this.toast.error(mensajeDe(err, "No se pudo armar el pedido de mejora."));
        this.$emit("cerrar");
      } finally { this.cargando = false; }
    },
    async enviar() {
      this.enviando = true;
      try {
        const { data } = await api.post(`/cotizaciones/${this.cotizacionId}/pedir-mejora`, { texto: this.texto.trim() });
        const salio = data?.envio?.resultado === "enviado";
        this.toast[salio ? "success" : "warning"](data?.message || "Pedido de mejora registrado.", { timeout: salio ? 5000 : 9000 });
        this.$emit("enviado", data);
      } catch (err) {
        this.toast.error(mensajeDe(err, "No se pudo pedir la mejora."));
      } finally { this.enviando = false; }
    },
  },
  mounted() { this.cargar(); },
};
</script>

<style scoped>
.caja { max-width: 560px; }
.centro { text-align: center; padding: 30px; }
.dato { font-size: 0.9rem; margin-top: 0; }
.casilla { display: flex; gap: 8px; align-items: flex-start; font-size: 0.88rem; margin-bottom: 12px; cursor: pointer; }
.campo { display: flex; flex-direction: column; gap: 4px; font-size: 0.85rem; font-weight: 600; }
.campo textarea { padding: 8px 10px; border: 1.5px solid var(--color-surface-2); border-radius: 8px; font-size: 0.92rem; font-family: inherit; }
.ayuda { font-size: 0.8rem; color: var(--color-text-muted); }
.acciones { display: flex; gap: 10px; flex-wrap: wrap; }
.acciones .btn-action { flex: 1; min-width: 160px; }
.gris { background: #6b7280; }
</style>
