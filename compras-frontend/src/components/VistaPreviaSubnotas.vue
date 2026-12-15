<template>
  <!-- Lo que ve Compras cuando le llega una nota: el sistema ya la dividió en
       subnotas por rubro, cada una con hasta 5 proveedores propuestos: los por
       defecto del rubro (Rubros) y, si son menos, otros del rubro. Antes de
       autorizar se puede mover un renglón, crear o renombrar una subnota,
       borrar una vacía, agregar o sacar proveedores, o devolverle la nota al
       jefe de obra. Al autorizar sale un pedido por subnota y proveedor. -->
  <div class="previa">
    <div class="card cabeza">
      <div>
        <div class="titulo"><i class="fas fa-layer-group"></i> Revisá los pedidos antes de mandarlos</div>
        <p class="ayuda">Cada subnota se le pide a sus proveedores con su propio código y su PDF. De entrada van hasta 5 por subnota: los por defecto de su rubro. Podés mover renglones, agregar o sacar proveedores (los que quieras), o devolverle la nota al jefe de obra.</p>
      </div>
    </div>

    <p v-if="sinSubnota.length" class="aviso mal">
      Hay {{ sinSubnota.length }} renglón(es) sin subnota: {{ sinSubnota.map((i) => i.descripcion).join(", ") }}.
    </p>

    <div v-for="s in subnotas" :key="s.id" class="card subnota">
      <div class="sub-cabeza">
        <span class="codigo">{{ s.codigo }}</span>
        <input class="nombre" v-model="nombres[s.id]" @keyup.enter="$event.target.blur()" @blur="renombrar(s)" :aria-label="`Nombre de ${s.codigo}`" />
        <span class="cuenta">{{ s.items.length }} renglón(es)</span>
        <button v-if="!s.items.length" class="btn-sm btn-delete" type="button" :disabled="ocupado" @click="borrar(s)"><i class="fas fa-trash"></i> Borrar</button>
      </div>

      <div class="bloque">
        <div class="bloque-titulo">Materiales</div>
        <p v-if="!s.items.length" class="vacio">Sin renglones: mové alguno acá o borrala.</p>
        <div v-for="i in s.items" :key="i.id" class="renglon">
          <div class="desc">{{ i.descripcion }} <small>{{ fmtCantidad(i.cantidad) }} {{ i.unidad }}</small></div>
          <select v-if="subnotas.length > 1" class="mover" :disabled="ocupado" @change="mover(i, $event)" :aria-label="`Mover ${i.descripcion}`">
            <option value="">Mover a…</option>
            <option v-for="o in subnotas.filter((x) => x.id !== s.id)" :key="o.id" :value="o.id">{{ o.codigo }} · {{ nombres[o.id] || o.nombre }}</option>
          </select>
        </div>
      </div>

      <div class="bloque">
        <div class="bloque-titulo">Proveedores a los que se les pide</div>
        <p v-if="!s.proveedores.length" class="vacio mal">Sin proveedores: agregá al menos uno.</p>
        <div class="chips">
          <span v-for="p in s.proveedores" :key="p.cotizacion_id" class="chip">
            {{ p.nombre }}
            <i v-if="!telefonoValido(p.telefono)" class="fas fa-triangle-exclamation sin-tel" title="Sin teléfono: no le llega el WhatsApp"></i>
            <button type="button" class="quitar" :disabled="ocupado" :title="`Sacar a ${p.nombre}`" @click="quitar(s, p)">✕</button>
          </span>
        </div>
        <select class="agregar" :disabled="ocupado" @change="agregar(s, $event)">
          <option value="">+ Agregar proveedor…</option>
          <optgroup v-if="delRubro(s).length" label="Del rubro">
            <option v-for="p in delRubro(s)" :key="p.id" :value="p.id">{{ p.nombre }}{{ p.telefono ? "" : " (sin teléfono)" }}</option>
          </optgroup>
          <optgroup label="Otros proveedores">
            <option v-for="p in otros(s)" :key="p.id" :value="p.id">{{ p.nombre }}{{ p.telefono ? "" : " (sin teléfono)" }}</option>
          </optgroup>
        </select>
      </div>
    </div>

    <div class="card nueva">
      <input v-model="nueva" placeholder="Nombre de una subnota nueva (por ejemplo: Piedra partida)" @keyup.enter="crear" />
      <button class="btn-action btn-info" type="button" :disabled="ocupado || !nueva.trim()" @click="crear"><i class="fas fa-plus"></i> Nueva subnota</button>
    </div>

    <div class="card final">
      <ul v-if="problemas.length" class="problemas">
        <li v-for="(p, k) in problemas" :key="k"><i class="fas fa-triangle-exclamation"></i> {{ p }}</li>
      </ul>
      <div class="botones">
        <button class="btn-action btn-delete devolver" type="button" :disabled="ocupado" @click="mostrarDevolver = true">
          <i class="fas fa-rotate-left"></i> Devolver al jefe de obra
        </button>
        <button class="btn-action btn-create-obra autorizar" type="button" :disabled="ocupado || problemas.length > 0" @click="autorizar">
          <i :class="['fas', autorizando ? 'fa-spinner fa-spin' : 'fa-paper-plane']"></i>
          Autorizar y enviar {{ totalPedidos }} pedido(s)
        </button>
      </div>
    </div>

    <div v-if="mostrarDevolver" class="modal-backdrop" @click.self="mostrarDevolver = false">
      <div class="modal-box">
        <div class="modal-header"><span>Devolver la nota al jefe de obra</span><button class="modal-close" type="button" @click="mostrarDevolver = false">✕</button></div>
        <div class="modal-body">
          <div class="form-group">
            <label>¿Qué tiene que corregir?</label>
            <textarea v-model="motivo" rows="4" placeholder="Por ejemplo: falta la medida del cable"></textarea>
          </div>
          <div class="botones">
            <button class="btn-action btn-delete" type="button" :disabled="ocupado || !motivo.trim()" @click="devolver">Devolver</button>
            <button class="btn-action gris" type="button" @click="mostrarDevolver = false">Cancelar</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { cantidad, mensajeDe } from "../utils/estados.js";

export default {
  name: "VistaPreviaSubnotas",
  props: {
    notaId: { type: [Number, String], required: true },
    subnotas: { type: Array, required: true },
    sinSubnota: { type: Array, default: () => [] },
    proveedores: { type: Array, default: () => [] },   // todos los activos, con proveedorRubros
  },
  // cambio: recargar; autorizada: { message, pedidos }; devuelta
  emits: ["cambio", "autorizada", "devuelta"],
  setup() { return { toast: useToast() }; },
  data() { return { ocupado: false, autorizando: false, nueva: "", nombres: {}, mostrarDevolver: false, motivo: "" }; },
  computed: {
    problemas() {
      const p = [];
      if (this.sinSubnota.length) p.push("Hay renglones sin subnota.");
      for (const s of this.subnotas) {
        if (!s.items.length) p.push(`${s.codigo} no tiene renglones: borrala o mové algo ahí.`);
        if (!s.proveedores.length) p.push(`${s.codigo} (${s.nombre}) no tiene proveedores.`);
      }
      if (!this.subnotas.length) p.push("La nota no tiene subnotas.");
      return p;
    },
    totalPedidos() { return this.subnotas.reduce((t, s) => t + s.proveedores.length, 0); },
  },
  watch: {
    subnotas: { immediate: true, handler(lista) { this.nombres = Object.fromEntries(lista.map((s) => [s.id, s.nombre])); } },
  },
  methods: {
    fmtCantidad: cantidad,
    telefonoValido: (t) => String(t || "").replace(/\D/g, "").length >= 8,
    yaEsta: (s, p) => s.proveedores.some((x) => x.proveedor_id === p.id),
    delRubro(s) { return this.proveedores.filter((p) => !this.yaEsta(s, p) && (p.proveedorRubros || []).some((r) => r.rubro_id === s.rubro_id)); },
    otros(s) { return this.proveedores.filter((p) => !this.yaEsta(s, p) && !(p.proveedorRubros || []).some((r) => r.rubro_id === s.rubro_id)); },
    async hacer(fn, ok) {
      this.ocupado = true;
      try {
        const r = await fn();
        if (ok) this.toast.success(typeof ok === "function" ? ok(r) : ok);
        this.$emit("cambio");
        return r;
      } catch (err) {
        this.toast.error(mensajeDe(err, "No se pudo hacer el cambio."));
        this.$emit("cambio");
        return null;
      } finally { this.ocupado = false; }
    },
    renombrar(s) {
      const nombre = String(this.nombres[s.id] || "").trim();
      if (!nombre || nombre === s.nombre) { this.nombres[s.id] = s.nombre; return; }
      this.hacer(() => api.put(`/notas-pedido/${this.notaId}/subnotas/${s.id}`, { nombre }), "Nombre guardado.");
    },
    borrar(s) { this.hacer(() => api.delete(`/notas-pedido/${this.notaId}/subnotas/${s.id}`), "Subnota borrada."); },
    mover(item, e) {
      const destino = e.target.value;
      e.target.value = "";
      if (!destino) return;
      this.hacer(() => api.put(`/notas-pedido/${this.notaId}/renglones/${item.id}`, { subnota_id: Number(destino) }), (r) => r.data?.message || "Renglón movido.");
    },
    agregar(s, e) {
      const id = e.target.value;
      e.target.value = "";
      if (!id) return;
      this.hacer(() => api.post(`/notas-pedido/${this.notaId}/subnotas/${s.id}/proveedores`, { proveedor_id: Number(id) }), (r) => r.data?.message || "Proveedor agregado.");
    },
    quitar(s, p) { this.hacer(() => api.delete(`/notas-pedido/${this.notaId}/subnotas/${s.id}/proveedores/${p.proveedor_id}`), `${p.nombre} sacado de ${s.codigo}.`); },
    async crear() {
      const nombre = this.nueva.trim();
      if (!nombre) return;
      const r = await this.hacer(() => api.post(`/notas-pedido/${this.notaId}/subnotas`, { nombre }), (x) => `Subnota ${x.data?.codigo} creada: mové renglones y agregale proveedores.`);
      if (r) this.nueva = "";
    },
    async devolver() {
      const r = await this.hacer(() => api.put(`/notas-pedido/${this.notaId}/rechazar`, { motivo_rechazo: this.motivo.trim() }), "Nota devuelta al jefe de obra.");
      if (r) { this.mostrarDevolver = false; this.$emit("devuelta"); }
    },
    async autorizar() {
      if (!confirm(`¿Autorizar la nota y mandar ${this.totalPedidos} pedido(s) de cotización?`)) return;
      this.ocupado = true; this.autorizando = true;
      try {
        const { data } = await api.put(`/notas-pedido/${this.notaId}/autorizar`);
        this.$emit("autorizada", data);
      } catch (err) {
        this.toast.error(mensajeDe(err, "No se pudo autorizar."), { timeout: 9000 });
        this.$emit("cambio");
      } finally { this.ocupado = false; this.autorizando = false; }
    },
  },
};
</script>

<style scoped>
.previa { display: grid; gap: 14px; }
.cabeza .titulo { font-weight: 800; color: var(--color-accent); font-size: 1.05rem; display: flex; gap: 8px; align-items: center; }
.ayuda { font-size: 0.85rem; color: var(--color-text-muted); margin: 6px 0 0; }
.aviso { border-radius: 8px; padding: 8px 12px; font-size: 0.88rem; margin: 0; }
.mal { color: #b91c1c; }
.aviso.mal { background: rgba(220, 38, 38, 0.08); }
.subnota { padding: 14px; }
.sub-cabeza { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.codigo { font-weight: 800; font-size: 0.8rem; color: #fff; background: var(--color-accent); border-radius: 6px; padding: 3px 8px; white-space: nowrap; }
.nombre { flex: 1; min-width: 160px; font-weight: 700; font-size: 1rem; padding: 6px 10px; border: 1.5px solid transparent; border-radius: 8px; background: var(--color-surface-2); color: var(--color-text); }
.nombre:focus { outline: none; border-color: var(--color-accent); background: #fff; }
.cuenta { font-size: 0.8rem; color: var(--color-text-muted); }
.bloque { margin-top: 10px; }
.bloque-titulo { font-size: 0.75rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--color-text-muted); margin-bottom: 6px; }
.vacio { font-size: 0.85rem; color: var(--color-text-muted); margin: 0 0 6px; }
.renglon { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 6px 8px; border-bottom: 1px solid var(--color-surface-2); flex-wrap: wrap; }
.desc { font-size: 0.92rem; }
.desc small { color: var(--color-text-muted); margin-left: 6px; }
.mover, .agregar { padding: 6px 8px; border: 1.5px solid var(--color-surface-2); border-radius: 8px; font-size: 0.85rem; background: #fff; max-width: 100%; }
.agregar { margin-top: 8px; width: 100%; max-width: 360px; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { display: inline-flex; align-items: center; gap: 6px; background: rgba(var(--accent-rgb), 0.08); color: var(--color-accent); border-radius: 999px; padding: 4px 6px 4px 12px; font-size: 0.85rem; font-weight: 600; }
.sin-tel { color: #b45309; }
.quitar { border: none; background: rgba(220, 38, 38, 0.12); color: #dc2626; border-radius: 50%; width: 22px; height: 22px; cursor: pointer; font-size: 0.75rem; line-height: 1; }
.nueva { display: flex; gap: 10px; flex-wrap: wrap; padding: 12px; }
.nueva input { flex: 1; min-width: 200px; padding: 8px 10px; border: 1.5px solid var(--color-surface-2); border-radius: 8px; font-size: 0.92rem; }
.final { padding: 14px; }
.problemas { list-style: none; padding: 0; margin: 0 0 12px; color: #b91c1c; font-size: 0.88rem; display: grid; gap: 4px; }
.botones { display: flex; gap: 10px; flex-wrap: wrap; }
.botones .btn-action { flex: 1; min-width: 200px; }
.autorizar { font-size: 1rem; }
.gris { background: #6b7280; }
</style>
