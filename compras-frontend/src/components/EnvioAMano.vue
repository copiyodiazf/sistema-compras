<template>
  <!-- Mandar a mano un pedido (o un pedido de mejora) cuando el WhatsApp del
       servidor no está configurado o el envío falló: el link abre WhatsApp con
       el texto ya escrito, el PDF se baja para adjuntarlo, y al terminar se
       avisa "Ya lo mandé" para que quede anotado. -->
  <div class="modal-backdrop" @click.self="$emit('cerrar')">
    <div class="modal-box caja">
      <div class="modal-header">
        <span><i class="fab fa-whatsapp"></i> Mandar a mano · {{ pedido.proveedor }}</span>
        <button class="modal-close" type="button" @click="$emit('cerrar')">✕</button>
      </div>
      <div class="modal-body">
        <p v-if="pedido.motivo" class="motivo"><i class="fas fa-circle-info"></i> {{ pedido.motivo }}</p>
        <p v-if="!pedido.link" class="sin-link">
          Este proveedor no tiene un teléfono de WhatsApp válido cargado. Cargalo en Proveedores, o mandale el PDF por otro lado.
        </p>
        <ol class="pasos">
          <li v-if="esPedido">
            Bajá el PDF del pedido <strong>{{ pedido.codigo }}</strong>.
            <button class="btn-sm btn-edit" type="button" :disabled="bajando" @click="bajarPdf">
              <i :class="['fas', bajando ? 'fa-spinner fa-spin' : 'fa-file-pdf']"></i> Bajar el PDF
            </button>
          </li>
          <li v-if="pedido.link">
            Abrí WhatsApp con el mensaje ya escrito.
            <a :href="pedido.link" target="_blank" rel="noopener" class="btn-action btn-whatsapp abrir">
              <i class="fab fa-whatsapp"></i> Abrir WhatsApp
            </a>
          </li>
          <li v-if="esPedido && pedido.link">Adjuntá el PDF en ese chat y mandá todo.</li>
          <li>Volvé acá y tocá <strong>Ya lo mandé</strong>.</li>
        </ol>
        <details class="texto">
          <summary>Ver el texto del mensaje</summary>
          <pre>{{ pedido.texto }}</pre>
          <button class="btn-sm btn-edit" type="button" @click="copiar"><i class="fas fa-copy"></i> Copiar el texto</button>
        </details>
        <div class="acciones">
          <button class="btn-action btn-create-obra" type="button" :disabled="guardando" @click="marcar">
            <i :class="['fas', guardando ? 'fa-spinner fa-spin' : 'fa-check']"></i> Ya lo mandé
          </button>
          <button class="btn-action gris" type="button" @click="$emit('cerrar')">Todavía no</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { mensajeDe } from "../utils/estados.js";

export default {
  name: "EnvioAMano",
  // pedido: { cotizacion_id, proveedor, codigo, link, texto, tipo ("pedido" | "mejora"), motivo }
  props: { pedido: { type: Object, required: true } },
  emits: ["cerrar", "hecho"],
  setup() { return { toast: useToast() }; },
  data() { return { bajando: false, guardando: false }; },
  computed: {
    esPedido() { return (this.pedido.tipo || "pedido") === "pedido"; },
  },
  methods: {
    async bajarPdf() {
      this.bajando = true;
      try {
        const { data } = await api.get(`/cotizaciones/${this.pedido.cotizacion_id}/pdf`, { responseType: "blob" });
        const url = URL.createObjectURL(data);
        const a = document.createElement("a");
        a.href = url;
        a.download = `Pedido_${this.pedido.codigo || ""}.pdf`.replace(/[^\w.\-]+/g, "_");
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      } catch (err) {
        this.toast.error(mensajeDe(err, "No se pudo bajar el PDF."));
      } finally { this.bajando = false; }
    },
    async copiar() {
      try { await navigator.clipboard.writeText(this.pedido.texto || ""); this.toast.success("Texto copiado."); }
      catch { this.toast.info("No se pudo copiar: seleccionalo y copialo a mano."); }
    },
    async marcar() {
      this.guardando = true;
      try {
        const { data } = await api.put(`/cotizaciones/${this.pedido.cotizacion_id}/enviado-a-mano`);
        this.toast.success(data?.message || "Anotado.");
        this.$emit("hecho");
      } catch (err) {
        this.toast.error(mensajeDe(err, "No se pudo anotar."));
      } finally { this.guardando = false; }
    },
  },
};
</script>

<style scoped>
.caja { max-width: 560px; }
.motivo { background: rgba(180, 83, 9, 0.1); color: #92400e; border-radius: 8px; padding: 8px 12px; font-size: 0.88rem; margin: 0 0 12px; }
.sin-link { background: rgba(220, 38, 38, 0.08); color: #b91c1c; border-radius: 8px; padding: 8px 12px; font-size: 0.88rem; }
.pasos { padding-left: 20px; margin: 0 0 12px; display: grid; gap: 10px; font-size: 0.92rem; }
.pasos li { line-height: 1.6; }
.abrir { text-decoration: none; display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; margin-left: 4px; }
.texto { margin-bottom: 14px; }
.texto summary { cursor: pointer; color: var(--color-accent); font-size: 0.88rem; font-weight: 600; }
.texto pre { white-space: pre-wrap; background: var(--color-surface-2); padding: 10px; border-radius: 8px; font-size: 0.82rem; font-family: inherit; }
.acciones { display: flex; gap: 10px; flex-wrap: wrap; }
.acciones .btn-action { flex: 1; min-width: 140px; }
.gris { background: #6b7280; }
</style>
