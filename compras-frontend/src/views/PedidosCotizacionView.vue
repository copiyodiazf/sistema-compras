<template>
  <!-- Los pedidos de cotización de una nota autorizada: uno por subnota y
       proveedor. Por cada uno, si salió (o hay que mandarlo a mano), si
       contestó, y qué hacer: reenviar, mandarlo a mano, cargar los precios a
       mano o subir el presupuesto que llegó por otro lado. -->
  <div>
    <div class="card" style="margin-bottom:16px;">
      <div class="card-title cabeza">
        <span><i class="fab fa-whatsapp"></i> Pedidos a proveedores — Nota N° {{ datos?.nota?.numero }}</span>
        <div class="botones">
          <button class="btn-action btn-notas" :disabled="ocupado || !hayPendientes" @click="reenviarTodos">
            <i class="fas fa-paper-plane"></i> Reenviar a los que no contestaron
          </button>
          <button class="btn-action btn-admin" @click="irA('CuadroComparativo')"><i class="fas fa-table"></i> Cuadros comparativos</button>
          <button class="btn-action gris" @click="irA('NotaPedidoDetalle')">← Volver a la nota</button>
        </div>
      </div>
      <p v-if="datos?.nota" class="sub">
        {{ datos.nota.obra }} · <span :class="['badge', estadoNota(datos.nota.estado).clase]">{{ estadoNota(datos.nota.estado).texto }}</span>
      </p>
      <p v-if="datos?.nota && !['en_cotizacion', 'cerrada'].includes(datos.nota.estado)" class="aviso">
        Esta nota todavía no se autorizó: los pedidos salen cuando Compras la autoriza desde la nota.
      </p>
    </div>

    <div v-if="loading" style="text-align:center; padding:40px;"><i class="fas fa-spinner fa-spin fa-2x"></i></div>

    <div v-for="s in datos?.subnotas || []" :key="s.id" class="card subnota">
      <div class="sub-cabeza">
        <span class="codigo">{{ s.codigo }}</span>
        <strong>{{ s.nombre }}</strong>
        <span class="muted">{{ s.items.length }} material(es)</span>
        <span v-if="adjudicadoA(s)" class="badge badge-green">Adjudicada a {{ adjudicadoA(s) }}</span>
      </div>
      <p class="materiales">{{ s.items.map((i) => `${i.descripcion} (${cantidad(i.cantidad)} ${i.unidad})`).join(" · ") }}</p>

      <div v-for="p in s.proveedores" :key="p.cotizacion_id" class="pedido">
        <div class="quien">
          <div class="nombre">{{ p.nombre }}</div>
          <div class="muted">{{ p.telefono || "sin teléfono" }}</div>
        </div>
        <div class="estado">
          <span :class="['badge', estadoCotizacion(p.estado).clase]">{{ estadoCotizacion(p.estado).texto }}</span>
          <span v-if="p.ronda > 1" class="badge badge-gray">Ronda {{ p.ronda }}</span>
          <div :class="['envio', estadoEnvio(p.envio_estado).clase]">
            <i :class="['fas', estadoEnvio(p.envio_estado).icono]"></i>
            {{ p.envio_tipo === 'mejora' ? 'Pedido de mejora: ' : '' }}{{ estadoEnvio(p.envio_estado).texto }}
            <span v-if="p.envio_fecha" class="muted">· {{ fechaHora(p.envio_fecha) }}</span>
          </div>
          <div v-if="p.envio_motivo && p.a_mano" class="motivo">{{ p.envio_motivo }}</div>
          <div v-if="p.lectura_modelo" class="muted"><i class="fas fa-robot"></i> Leído con {{ p.lectura_modelo }} ({{ p.lectura_confianza }})</div>
        </div>
        <div class="acciones" v-if="editable">
          <button v-if="p.a_mano" class="btn-sm btn-edit" @click="abrirAMano(s, p)"><i class="fab fa-whatsapp"></i> Mandar a mano</button>
          <button v-if="p.estado === 'pendiente'" class="btn-sm btn-edit" :disabled="ocupado" @click="reenviar(p)"><i class="fas fa-rotate-right"></i> Reenviar</button>
          <button v-if="p.estado !== 'por_enviar'" class="btn-sm btn-edit" @click="editando = p.cotizacion_id"><i class="fas fa-pen"></i> Cargar a mano</button>
          <label v-if="p.estado !== 'adjudicada'" class="btn-sm btn-edit subir">
            <i :class="['fas', subiendo === p.cotizacion_id ? 'fa-spinner fa-spin' : 'fa-file-arrow-up']"></i> Subir presupuesto
            <input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.xlsx,.xls" multiple hidden :disabled="!!subiendo" @change="subir(p, $event)" />
          </label>
          <button v-if="p.estado === 'pendiente' && !p.con_precios" class="btn-sm btn-delete" :disabled="ocupado" @click="quitar(s, p)">Quitar</button>
        </div>
      </div>

      <div v-if="editable && s.estado !== 'adjudicada'" class="agregar">
        <select v-model="agregarA[s.id]">
          <option value="">+ Agregar otro proveedor…</option>
          <option v-for="pr in disponibles(s)" :key="pr.id" :value="pr.id">{{ pr.nombre }}{{ pr.telefono ? "" : " (sin teléfono)" }}</option>
        </select>
        <label class="casilla"><input type="checkbox" v-model="mandarAhora[s.id]" /> mandarle el pedido ahora</label>
        <button class="btn-sm btn-edit" :disabled="ocupado || !agregarA[s.id]" @click="agregar(s)">Agregar</button>
      </div>
    </div>

    <EnvioAMano v-if="aMano" :pedido="aMano" @cerrar="aMano = null" @hecho="aMano = null; cargar()" />
    <EditorCotizacion v-if="editando" :cotizacion-id="editando" @cerrar="editando = null" @guardado="editando = null; cargar()" />
    <ResultadoEnvio v-if="resultado" :pedidos="resultado.pedidos" :mensaje="resultado.message" @cerrar="resultado = null" @cambio="cargar" />
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import EnvioAMano from "../components/EnvioAMano.vue";
import EditorCotizacion from "../components/EditorCotizacion.vue";
import ResultadoEnvio from "../components/ResultadoEnvio.vue";
import { estadoNota, estadoCotizacion, estadoEnvio, cantidad, fechaHora, mensajeDe } from "../utils/estados.js";

export default {
  name: "PedidosCotizacionView",
  components: { EnvioAMano, EditorCotizacion, ResultadoEnvio },
  props: ["notaId", "obraId"],
  setup() { return { toast: useToast() }; },
  data() {
    return {
      datos: null, proveedores: [], loading: true, ocupado: false, subiendo: null,
      aMano: null, editando: null, resultado: null, agregarA: {}, mandarAhora: {},
    };
  },
  computed: {
    editable() { return this.datos?.nota?.estado === "en_cotizacion"; },
    hayPendientes() { return this.editable && (this.datos?.subnotas || []).some((s) => s.proveedores.some((p) => p.estado === "pendiente")); },
  },
  watch: { notaId() { this.cargar(); } },
  methods: {
    estadoNota, estadoCotizacion, estadoEnvio, cantidad, fechaHora,
    adjudicadoA: (s) => s.proveedores.find((p) => p.adjudicada)?.nombre || null,
    disponibles(s) { return this.proveedores.filter((p) => !s.proveedores.some((x) => x.proveedor_id === p.id)); },
    async cargar() {
      try {
        const [sub, prov] = await Promise.all([
          api.get(`/notas-pedido/${this.notaId}/subnotas`),
          this.proveedores.length ? Promise.resolve({ data: this.proveedores }) : api.get("/proveedores"),
        ]);
        this.datos = sub.data;
        this.proveedores = (prov.data || []).filter((p) => p.activo);
        for (const s of this.datos.subnotas) {
          if (this.mandarAhora[s.id] === undefined) this.mandarAhora[s.id] = true;
          if (this.agregarA[s.id] === undefined) this.agregarA[s.id] = "";
        }
      } catch (err) {
        this.toast.error(mensajeDe(err, "No se pudieron cargar los pedidos."));
      } finally { this.loading = false; }
    },
    abrirAMano(s, p) {
      this.aMano = { cotizacion_id: p.cotizacion_id, proveedor: p.nombre, codigo: s.codigo, motivo: p.envio_motivo, ...p.a_mano };
    },
    async reenviar(p) {
      this.ocupado = true;
      try {
        const { data } = await api.post(`/notas-pedido/${this.notaId}/reenviar-pedido`, { cotizacion_id: p.cotizacion_id });
        this.resultado = data;
        await this.cargar();
      } catch (err) { this.toast.error(mensajeDe(err, "No se pudo reenviar.")); }
      finally { this.ocupado = false; }
    },
    async reenviarTodos() {
      if (!confirm("¿Reenviar el pedido a todos los que todavía no contestaron?")) return;
      this.ocupado = true;
      try {
        const { data } = await api.post(`/notas-pedido/${this.notaId}/reenviar-pedido`, {});
        if (data?.pedidos && (data.pedidos.enviados.length || data.pedidos.a_mano.length || data.pedidos.fallidos.length)) this.resultado = data;
        else this.toast.info(data?.message || "No había a quién reenviarle.");
        await this.cargar();
      } catch (err) { this.toast.error(mensajeDe(err, "No se pudo reenviar.")); }
      finally { this.ocupado = false; }
    },
    async subir(p, e) {
      const archivos = Array.from(e.target.files || []);
      e.target.value = "";
      if (!archivos.length) return;
      this.subiendo = p.cotizacion_id;
      try {
        const form = new FormData();
        for (const a of archivos) form.append("archivos", a);
        const { data } = await api.post(`/cotizaciones/${p.cotizacion_id}/importar-archivo`, form, { headers: { "Content-Type": "multipart/form-data" }, timeout: 180000 });
        this.toast.success(data?.message || "Presupuesto leído.", { timeout: 9000 });
        await this.cargar();
      } catch (err) {
        this.toast.error(mensajeDe(err, "No se pudo leer el presupuesto."), { timeout: 9000 });
      } finally { this.subiendo = null; }
    },
    async quitar(s, p) {
      if (!confirm(`¿Sacar a ${p.nombre} de ${s.codigo}?`)) return;
      this.ocupado = true;
      try {
        await api.delete(`/notas-pedido/${this.notaId}/subnotas/${s.id}/proveedores/${p.proveedor_id}`);
        this.toast.success("Proveedor sacado.");
        await this.cargar();
      } catch (err) { this.toast.error(mensajeDe(err, "No se pudo sacar.")); }
      finally { this.ocupado = false; }
    },
    async agregar(s) {
      this.ocupado = true;
      try {
        const { data } = await api.post(`/notas-pedido/${this.notaId}/subnotas/${s.id}/proveedores`, {
          proveedor_id: Number(this.agregarA[s.id]), enviar: !!this.mandarAhora[s.id],
        });
        this.agregarA[s.id] = "";
        if (data?.envio && data.envio.resultado !== "enviado") {
          this.resultado = { message: data.message, pedidos: { enviados: [], a_mano: data.envio.resultado === "a_mano" ? [data.envio] : [], fallidos: data.envio.resultado === "fallo" ? [data.envio] : [] } };
        } else this.toast.success(data?.message || "Proveedor agregado.");
        await this.cargar();
      } catch (err) { this.toast.error(mensajeDe(err, "No se pudo agregar.")); }
      finally { this.ocupado = false; }
    },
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
.aviso { background: rgba(180, 83, 9, 0.1); color: #92400e; border-radius: 8px; padding: 8px 12px; font-size: 0.88rem; }
.subnota { margin-bottom: 14px; padding: 14px; }
.sub-cabeza { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.codigo { font-weight: 800; font-size: 0.8rem; color: #fff; background: var(--color-accent); border-radius: 6px; padding: 3px 8px; }
.muted { color: var(--color-text-muted); font-size: 0.8rem; }
.materiales { font-size: 0.85rem; color: var(--color-text-muted); margin: 6px 0 10px; }
.pedido { display: grid; grid-template-columns: minmax(140px, 1fr) minmax(200px, 1.4fr) auto; gap: 12px; align-items: center; padding: 10px; border-top: 1px solid var(--color-surface-2); }
.nombre { font-weight: 700; }
.estado { display: flex; flex-direction: column; gap: 4px; align-items: flex-start; }
.estado .badge + .badge { margin-left: 4px; }
.motivo { font-size: 0.8rem; color: #b45309; }
.acciones { display: flex; flex-wrap: wrap; gap: 4px; justify-content: flex-end; }
.subir { cursor: pointer; display: inline-flex; align-items: center; gap: 4px; }
.agregar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding-top: 10px; border-top: 1px dashed var(--color-surface-2); margin-top: 6px; }
.agregar select { padding: 6px 8px; border: 1.5px solid var(--color-surface-2); border-radius: 8px; font-size: 0.85rem; max-width: 100%; }
.casilla { display: flex; gap: 4px; align-items: center; font-size: 0.82rem; }
.gris { background: #6b7280; }
@media (max-width: 760px) {
  .pedido { grid-template-columns: 1fr; }
  .acciones { justify-content: flex-start; }
}
</style>
