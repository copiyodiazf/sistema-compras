<template>
  <!-- Cómo salieron los pedidos (al autorizar o al reenviar): a quién le llegó,
       cuáles hay que mandar a mano y cuáles no salieron y por qué. -->
  <div class="modal-backdrop" @click.self="$emit('cerrar')">
    <div class="modal-box caja">
      <div class="modal-header">
        <span>{{ titulo }}</span>
        <button class="modal-close" type="button" @click="$emit('cerrar')">✕</button>
      </div>
      <div class="modal-body">
        <p v-if="mensaje && !hayAlgo" class="mensaje">{{ mensaje }}</p>

        <section v-if="pedidos.enviados?.length">
          <h4 class="ok"><i class="fas fa-check-circle"></i> Salieron por WhatsApp ({{ pedidos.enviados.length }})</h4>
          <ul><li v-for="p in pedidos.enviados" :key="p.cotizacion_id">{{ p.proveedor }} <span class="codigo">{{ p.codigo }}</span></li></ul>
        </section>

        <section v-if="pedidos.a_mano?.length">
          <h4 class="mano"><i class="fas fa-hand"></i> Para mandar a mano ({{ pedidos.a_mano.length }})</h4>
          <p class="ayuda">{{ pedidos.a_mano[0].motivo }}</p>
          <ul>
            <li v-for="p in pedidos.a_mano" :key="p.cotizacion_id" class="fila">
              <span>{{ p.proveedor }} <span class="codigo">{{ p.codigo }}</span></span>
              <span v-if="hechos.has(p.cotizacion_id)" class="hecho"><i class="fas fa-check"></i> Mandado</span>
              <button v-else class="btn-sm btn-edit" type="button" @click="abierto = p"><i class="fab fa-whatsapp"></i> Mandar</button>
            </li>
          </ul>
        </section>

        <section v-if="pedidos.fallidos?.length">
          <h4 class="mal"><i class="fas fa-triangle-exclamation"></i> No salieron ({{ pedidos.fallidos.length }})</h4>
          <ul>
            <li v-for="p in pedidos.fallidos" :key="p.cotizacion_id" class="fila">
              <span>{{ p.proveedor }} <span class="codigo">{{ p.codigo }}</span><br /><small>{{ p.motivo }}</small></span>
              <span v-if="hechos.has(p.cotizacion_id)" class="hecho"><i class="fas fa-check"></i> Mandado</span>
              <button v-else class="btn-sm btn-edit" type="button" @click="abierto = p"><i class="fab fa-whatsapp"></i> Mandar a mano</button>
            </li>
          </ul>
          <p class="ayuda">Desde "Pedidos a proveedores" se les puede reenviar más tarde.</p>
        </section>

        <button class="btn-action btn-info listo" type="button" @click="$emit('cerrar')">Listo</button>
      </div>
    </div>
    <EnvioAMano v-if="abierto" :pedido="abierto" @cerrar="abierto = null" @hecho="marcarHecho" />
  </div>
</template>

<script>
import EnvioAMano from "./EnvioAMano.vue";

export default {
  name: "ResultadoEnvio",
  components: { EnvioAMano },
  props: {
    pedidos: { type: Object, required: true },   // { enviados, a_mano, fallidos }
    mensaje: { type: String, default: "" },
    titulo: { type: String, default: "Cómo salieron los pedidos" },
  },
  emits: ["cerrar", "cambio"],
  data() { return { abierto: null, hechos: new Set() }; },
  computed: {
    hayAlgo() { return ["enviados", "a_mano", "fallidos"].some((k) => this.pedidos?.[k]?.length); },
  },
  methods: {
    marcarHecho() {
      this.hechos = new Set([...this.hechos, this.abierto.cotizacion_id]);
      this.abierto = null;
      this.$emit("cambio");
    },
  },
};
</script>

<style scoped>
.caja { max-width: 600px; }
.mensaje { font-size: 0.88rem; color: var(--color-text-muted); margin-top: 0; }
section { margin-bottom: 14px; }
h4 { margin: 0 0 6px; font-size: 0.95rem; display: flex; align-items: center; gap: 6px; }
.ok { color: #15803d; } .mano { color: #b45309; } .mal { color: #dc2626; }
ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.fila { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 6px 8px; background: var(--color-surface-2); border-radius: 8px; flex-wrap: wrap; }
.codigo { font-size: 0.75rem; font-weight: 700; color: var(--color-accent); background: rgba(var(--accent-rgb), 0.08); border-radius: 6px; padding: 1px 6px; margin-left: 4px; }
.ayuda { font-size: 0.8rem; color: var(--color-text-muted); margin: 4px 0; }
.hecho { color: #15803d; font-weight: 700; font-size: 0.82rem; }
.listo { width: 100%; }
small { color: #b91c1c; }
</style>
