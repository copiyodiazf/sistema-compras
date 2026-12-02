<template>
  <div>
    <div class="card" style="max-width:860px; margin:0 auto;">
      <div class="card-title">
        {{ esEdicion ? '✏️ Editar Nota de Pedido' : '➕ Nueva Nota de Pedido' }}
      </div>

      <!-- Cabecera -->
      <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:16px; margin-bottom:24px;">
        <div class="form-group" style="margin:0;">
          <label>N° Nota</label>
          <!-- El número lo pone el servidor al guardar: el que se ve es el que
               tendría ahora, y si otro guarda antes, le toca el siguiente. Una
               vez guardada, lo corrige solo un administrador. -->
          <input type="text" v-model="form.numero" :readonly="!puedeCambiarNumero" :disabled="!puedeCambiarNumero" style="background:var(--color-surface-2); cursor:not-allowed; font-weight:600;" />
          <small v-if="!esEdicion" style="color:var(--color-text-muted); font-size:0.75rem;">Se confirma al guardar</small>
        </div>
        <div class="form-group" style="margin:0;">
          <label>Fecha *</label>
          <input type="date" v-model="form.fecha" />
        </div>
        <div class="form-group" style="margin:0;">
          <label>Obra *</label>
          <!-- Si viene obraId por ruta, mostrar solo el nombre -->
          <div v-if="obraId" style="padding:8px 12px; background:var(--color-surface-2); border-radius:8px; font-size:0.9rem; border:1.5px solid var(--color-surface-2); min-height:38px; display:flex; align-items:center;">
            {{ obraNombre || 'Cargando...' }}
          </div>
          <select v-else v-model="form.obra_id">
            <option value="">{{ obras.length ? 'Seleccionar obra' : 'No hay obras abiertas' }}</option>
            <option v-for="o in obras" :key="o.id" :value="o.id">{{ o.nombre }}</option>
          </select>
        </div>
      </div>

      <!-- Ítems -->
      <div style="margin-bottom:16px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
          <h3 style="margin:0; color:var(--color-accent); font-size:1rem;">Materiales solicitados</h3>
          <div style="display:flex; gap:8px;">
            <button type="button" class="btn-action btn-proveedores" @click="abrirModalExcel" style="padding:7px 16px; font-size:0.85rem;">
              <i class="fas fa-file-upload"></i> Cargar desde archivo
            </button>
            <button type="button" class="btn-action btn-info" @click="agregarItem" style="padding:7px 16px; font-size:0.85rem;">
              <i class="fas fa-plus"></i> Agregar ítem
            </button>
          </div>
        </div>

        <div v-if="form.items.length === 0" style="text-align:center; color:var(--color-text-muted); padding:20px;">
          Agregá al menos un material.
        </div>

        <div v-for="(item, idx) in form.items" :key="idx" class="item-row">
          <!-- Material (SELECT del glosario agrupado por rubro) -->
          <div class="form-group" style="margin:0; flex:2.5;">
            <label>Material *</label>
            <select v-model="item.glosario_id" @change="seleccionarMaterial(idx)" style="width:100%;">
              <option value="">Seleccionar material...</option>
              <optgroup v-for="grupo in rubrosConItems" :key="grupo.nombre" :label="grupo.nombre">
                <option v-for="m in grupo.items" :key="m.id" :value="m.id">{{ m.nombre }}</option>
              </optgroup>
            </select>
          </div>

          <!-- Rubro (auto-completado, solo lectura) -->
          <div class="form-group" style="margin:0; flex:1.2;">
            <label>Rubro</label>
            <div class="rubro-badge">
              {{ item.rubro_id ? (rubros.find(r => r.id === item.rubro_id)?.nombre || '—') : '—' }}
            </div>
          </div>

          <!-- Cantidad -->
          <div class="form-group" style="margin:0; flex:0.7;">
            <label>Cantidad *</label>
            <input type="number" v-model="item.cantidad" min="0.001" step="0.001" />
          </div>

          <!-- Unidad (editable post-selección) -->
          <div class="form-group" style="margin:0; flex:0.6;">
            <label>Unidad *</label>
            <input type="text" v-model="item.unidad" placeholder="m, kg, u..." />
          </div>

          <!-- Observaciones -->
          <div class="form-group" style="margin:0; flex:1.5;">
            <label>Observaciones</label>
            <input type="text" v-model="item.observaciones" placeholder="Opcional" />
          </div>

          <div style="display:flex; align-items:flex-end; padding-bottom:2px;">
            <button type="button" class="btn-sm btn-delete" @click="quitarItem(idx)" title="Eliminar ítem">✕</button>
          </div>
        </div>
      </div>

      <!-- Acciones -->
      <div style="display:flex; gap:12px; margin-top:8px;">
        <button class="btn-action btn-notas" @click="guardar" :disabled="loading" style="flex:1;">
          <span v-if="loading"><i class="fas fa-spinner fa-spin"></i> Guardando...</span>
          <span v-else>{{ esEdicion ? 'Guardar cambios' : 'Crear Nota de Pedido' }}</span>
        </button>
        <button class="btn-action" style="background:#6b7280;" @click="cancelar">Cancelar</button>
      </div>
    </div>
  </div>

  <!-- ── MODAL: CARGAR NOTA DESDE EXCEL ────────────────────────── -->
  <div v-if="excelModal.visible" class="modal-overlay" @click.self="cerrarModalExcel">
    <div class="modal-box">

      <!-- PASO 1: subir archivo -->
      <div v-if="!excelModal.preview">
        <div class="modal-title">📂 Cargar nota de pedido desde archivo</div>
        <p style="font-size:0.85rem; color:var(--color-text-muted); margin-bottom:16px;">
          Subí un <strong>Excel</strong>, <strong>PDF</strong> o <strong>foto</strong> de la nota de pedido. El sistema detectará los materiales automáticamente.
        </p>
        <div class="drop-zone" @click="$refs.excelFileInput.click()" @dragover.prevent @drop.prevent="onExcelDrop">
          <i :class="['fas', excelModal.archivo ? 'fa-file-check' : 'fa-file-upload']"
             style="font-size:2rem; color:var(--color-accent); margin-bottom:8px; display:block;"></i>
          <div v-if="excelModal.archivo">{{ excelModal.archivo.name }}</div>
          <div v-else style="color:var(--color-text-muted);">Click o arrastrá el archivo aquí<br><small>.xlsx · .pdf · .jpg · .png</small></div>
        </div>
        <input ref="excelFileInput" type="file" accept=".xlsx,.xls,.pdf,.jpg,.jpeg,.png,.webp" style="display:none;" @change="onExcelFileChange" />
        <div style="display:flex; gap:10px; margin-top:16px;">
          <button class="btn-action btn-proveedores" style="flex:1;"
            @click="procesarExcel" :disabled="excelModal.cargando || !excelModal.archivo">
            <span v-if="excelModal.cargando"><i class="fas fa-spinner fa-spin"></i> Procesando...</span>
            <span v-else><i class="fas fa-search"></i> Procesar archivo</span>
          </button>
          <button class="btn-action" style="background:#6b7280;" @click="cerrarModalExcel">Cancelar</button>
        </div>
      </div>

      <!-- PASO 2: preview de ítems detectados -->
      <div v-else>
        <div class="modal-title">✅ Revisá los ítems detectados</div>

        <!-- Ítems mapeados -->
        <div v-if="excelModal.preview.items_mapeados.length">
          <h4 style="color:#16a34a; margin:8px 0 6px; font-size:0.9rem;">
            ✓ Materiales reconocidos ({{ excelModal.preview.items_mapeados.length }})
          </h4>
          <div style="max-height:220px; overflow-y:auto; margin-bottom:12px;">
            <table style="width:100%; border-collapse:collapse; font-size:0.82rem;">
              <thead>
                <tr style="background:var(--color-surface-2);">
                  <th style="padding:6px 8px; text-align:left;">Material glosario</th>
                  <th style="padding:6px 8px; text-align:left; width:90px;">Rubro</th>
                  <th style="padding:6px 8px; text-align:left;">Del archivo</th>
                  <th style="padding:6px 8px; text-align:center; width:68px;">Confianza</th>
                  <th style="padding:6px 8px; text-align:center; width:75px;">Cant.</th>
                  <th style="padding:6px 8px; width:32px;"></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(item, idx) in excelModal.preview.items_mapeados" :key="idx"
                    style="border-bottom:1px solid var(--color-surface-2);">
                  <td style="padding:4px 8px;">
                    <select v-model="item.glosario_id" @change="corregirMapeado(item)"
                      style="width:100%; padding:3px 6px; border-radius:6px; border:1.5px solid var(--color-surface-2); font-size:0.8rem; font-weight:600;">
                      <optgroup v-for="g in rubrosConItems" :key="g.nombre" :label="g.nombre">
                        <option v-for="m in g.items" :key="m.id" :value="m.id">{{ m.nombre }}</option>
                      </optgroup>
                    </select>
                  </td>
                  <td style="padding:6px 8px; color:var(--color-accent); font-size:0.78rem;">{{ item.rubro_nombre }}</td>
                  <td style="padding:6px 8px; color:var(--color-text-muted); font-style:italic; font-size:0.78rem;">{{ item.descripcion_excel }}</td>
                  <td style="padding:6px 8px; text-align:center;">
                    <span :class="['conf-badge', item.confianza >= 80 ? 'conf-verde' : item.confianza >= 60 ? 'conf-amarillo' : 'conf-rojo']">
                      {{ item.confianza }}%
                    </span>
                  </td>
                  <td style="padding:6px 8px; text-align:center;">
                    <input type="number" v-model.number="item.cantidad" min="0.001" step="0.001"
                      style="width:65px; padding:3px 6px; border-radius:6px; border:1.5px solid var(--color-surface-2); text-align:center;" />
                  </td>
                  <td style="padding:6px 8px; text-align:center;">
                    <button @click="rechazarMapeado(item, idx)" :disabled="item._agregando"
                      title="Match incorrecto — agregar al glosario como nuevo material"
                      style="background:none; border:none; color:#ef4444; cursor:pointer; font-size:1rem;">
                      <i v-if="item._agregando" class="fas fa-spinner fa-spin" style="font-size:0.8rem;"></i>
                      <span v-else>✕</span>
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- Ítems auto-agregados al glosario -->
        <div v-if="excelModal.preview.items_auto_agregados && excelModal.preview.items_auto_agregados.length">
          <h4 style="color:#7c3aed; margin:8px 0 6px; font-size:0.9rem;">
            ✨ Nuevos en glosario — agregados automáticamente ({{ excelModal.preview.items_auto_agregados.length }})
          </h4>
          <div style="max-height:180px; overflow-y:auto; margin-bottom:12px;">
            <table style="width:100%; border-collapse:collapse; font-size:0.82rem;">
              <thead>
                <tr style="background:#f5f3ff;">
                  <th style="padding:6px 8px; text-align:left;">Material (nuevo)</th>
                  <th style="padding:6px 8px; text-align:left;">Rubro asignado</th>
                  <th style="padding:6px 8px; text-align:left;">Unidad</th>
                  <th style="padding:6px 8px; text-align:center; width:80px;">Cant.</th>
                  <th style="padding:6px 8px; width:32px;"></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(item, idx) in excelModal.preview.items_auto_agregados" :key="'aa'+idx"
                    style="border-bottom:1px solid #ede9fe;">
                  <td style="padding:6px 8px; font-weight:600;">
                    {{ item.nombre_glosario }}
                    <span style="font-size:0.7rem; background:#ede9fe; color:#7c3aed; border-radius:4px; padding:1px 5px; margin-left:4px;">nuevo</span>
                  </td>
                  <td style="padding:6px 8px; color:#7c3aed; font-size:0.78rem;">{{ item.rubro_nombre }}</td>
                  <td style="padding:6px 8px; color:var(--color-text-muted); font-size:0.78rem;">{{ item.unidad }}</td>
                  <td style="padding:6px 8px; text-align:center;">
                    <input type="number" v-model.number="item.cantidad" min="0.001" step="0.001"
                      style="width:70px; padding:3px 6px; border-radius:6px; border:1.5px solid #ede9fe; text-align:center;" />
                  </td>
                  <td style="padding:6px 8px; text-align:center;">
                    <button @click="excelModal.preview.items_auto_agregados.splice(idx,1)"
                      style="background:none; border:none; color:#ef4444; cursor:pointer; font-size:1rem;">✕</button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- Ítems no mapeados (manual) -->
        <div v-if="excelModal.preview.items_no_mapeados && excelModal.preview.items_no_mapeados.length">
          <h4 style="color:#f59e0b; margin:8px 0 6px; font-size:0.9rem;">
            ⚠️ No reconocidos — asignar manualmente ({{ excelModal.preview.items_no_mapeados.length }})
          </h4>
          <div style="max-height:180px; overflow-y:auto; margin-bottom:12px;">
            <div v-for="(nm, idx) in excelModal.preview.items_no_mapeados" :key="'nm'+idx"
                 style="display:flex; gap:8px; align-items:center; padding:6px 0; border-bottom:1px solid var(--color-surface-2); font-size:0.82rem;">
              <span style="flex:1.2; color:var(--color-text-muted); font-style:italic;">{{ nm.descripcion_excel }}</span>
              <select v-model="nm.glosario_id" @change="aplicarSugerencia(nm)"
                style="flex:2; padding:4px 8px; border-radius:6px; border:1.5px solid var(--color-surface-2); font-size:0.8rem;">
                <option value="">Ignorar este ítem</option>
                <optgroup v-for="g in rubrosConItems" :key="g.nombre" :label="g.nombre">
                  <option v-for="m in g.items" :key="m.id" :value="m.id">{{ m.nombre }}</option>
                </optgroup>
              </select>
              <input type="number" v-model.number="nm.cantidad" min="0.001" step="0.001"
                style="width:70px; padding:3px 6px; border-radius:6px; border:1.5px solid var(--color-surface-2); text-align:center;" />
            </div>
          </div>
        </div>

        <div v-if="!excelModal.preview.items_mapeados.length && !(excelModal.preview.items_auto_agregados && excelModal.preview.items_auto_agregados.length) && !(excelModal.preview.items_no_mapeados && excelModal.preview.items_no_mapeados.length)"
             style="text-align:center; color:var(--color-text-muted); padding:16px;">
          No se encontraron ítems en el archivo. Verificá el formato.
        </div>

        <div style="display:flex; gap:10px; margin-top:12px;">
          <button class="btn-action btn-proveedores" style="flex:1;"
            @click="cargarItemsAlFormulario">
            <i class="fas fa-download"></i> Agregar al formulario
            ({{ (excelModal.preview.items_mapeados || []).filter(i => i.cantidad > 0).length +
                (excelModal.preview.items_auto_agregados || []).filter(i => i.cantidad > 0).length +
                (excelModal.preview.items_no_mapeados || []).filter(n => n.glosario_id).length }} ítems)
          </button>
          <button class="btn-action" style="background:#6b7280;" @click="excelModal.preview = null">
            <i class="fas fa-arrow-left"></i> Volver
          </button>
          <button class="btn-action" style="background:#6b7280;" @click="cerrarModalExcel">Cancelar</button>
        </div>
      </div>

    </div>
  </div>

</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { useAuthStore } from "../stores/authStore.js";

export default {
  name: "AgregarNotaPedidoView",
  props: ["notaId", "obraId"],
  setup() { return { toast: useToast(), authStore: useAuthStore() }; },
  data() {
    return {
      loading: false,
      obras: [],
      rubros: [],
      glosarioItems: [],
      obraNombre: "",
      excelModal: {
        visible: false,
        archivo: null,
        cargando: false,
        preview: null,
      },
      form: {
        numero: "",
        fecha: new Date().toISOString().split("T")[0],
        obra_id: "",
        items: [],
      },
    };
  },
  computed: {
    esEdicion() { return !!this.notaId; },
    puedeCambiarNumero() { return this.esEdicion && this.authStore.isAdmin; },
    rubrosConItems() {
      const map = {};
      for (const item of this.glosarioItems) {
        const nombre = item.rubro?.nombre || "Sin rubro";
        if (!map[nombre]) map[nombre] = { nombre, items: [] };
        map[nombre].items.push(item);
      }
      return Object.values(map).sort((a, b) => a.nombre.localeCompare(b.nombre));
    },
  },
  methods: {
    async cargarDatos() {
      try {
        const [obrasRes, rubrosRes, glosarioRes] = await Promise.all([
          api.get("/obras"),
          api.get("/rubros/activos"),
          api.get("/glosario/activos"),
        ]);
        this.obras = obrasRes.data || [];
        this.rubros = rubrosRes.data || [];
        this.glosarioItems = glosarioRes.data || [];

        if (this.obraId) {
          this.form.obra_id = Number(this.obraId);
          const obra = this.obras.find(o => o.id == this.obraId);
          this.obraNombre = obra?.nombre || "";
        }
      } catch { this.toast.error("Error al cargar datos."); }
    },
    async cargarNota() {
      try {
        const res = await api.get(`/notas-pedido/${this.notaId}`);
        const n = res.data;
        this.form.numero = n.numero;
        this.form.fecha = n.fecha;
        this.form.obra_id = n.obra_id;
        this.form.items = (n.items || []).map((i) => {
          const glosarioItem = this.glosarioItems.find(g => g.nombre === i.descripcion);
          return {
            glosario_id: glosarioItem?.id || "",
            rubro_id: i.rubro_id,
            descripcion: i.descripcion,
            cantidad: i.cantidad,
            unidad: i.unidad,
            observaciones: i.observaciones || "",
          };
        });
      } catch { this.toast.error("Error al cargar la nota."); }
    },
    agregarItem() {
      this.form.items.push({ glosario_id: "", rubro_id: "", descripcion: "", cantidad: 1, unidad: "", observaciones: "" });
    },
    quitarItem(idx) { this.form.items.splice(idx, 1); },
    seleccionarMaterial(idx) {
      const item = this.form.items[idx];
      const glosarioItem = this.glosarioItems.find(g => g.id === item.glosario_id);
      if (!glosarioItem) return;
      item.descripcion = glosarioItem.nombre;
      item.unidad = glosarioItem.unidad;
      item.rubro_id = glosarioItem.rubro_id;
    },
    // ── Modal Excel ────────────────────────────────────────────────
    abrirModalExcel() {
      this.excelModal = { visible: true, archivo: null, cargando: false, preview: null };
    },
    cerrarModalExcel() { this.excelModal.visible = false; },
    onExcelFileChange(e) { this.excelModal.archivo = e.target.files[0] || null; },
    onExcelDrop(e) { this.excelModal.archivo = e.dataTransfer.files[0] || null; },
    async procesarExcel() {
      if (!this.excelModal.archivo) return;
      this.excelModal.cargando = true;
      try {
        const formData = new FormData();
        formData.append("archivo", this.excelModal.archivo);
        const res = await api.post("/notas-pedido/parsear-archivo", formData, {
          headers: { "Content-Type": "multipart/form-data" },
        });
        // Inicializar campo glosario_id en no mapeados (para select manual)
        for (const nm of (res.data.items_no_mapeados || [])) {
          nm.glosario_id = nm.sugerencia?.glosario_id || "";
          if (nm.sugerencia) nm._sugerenciaData = nm.sugerencia;
        }
        this.excelModal.preview = res.data;
        // Recargar glosario para incluir los nuevos ítems auto-agregados
        if (res.data.items_auto_agregados?.length) {
          const glosarioRes = await api.get("/glosario/activos");
          this.glosarioItems = glosarioRes.data || [];
        }
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al procesar el archivo.");
      } finally { this.excelModal.cargando = false; }
    },
    aplicarSugerencia(nm) {
      // Cuando cambia el select en no-mapeados, actualizar datos del item
      const glosarioItem = this.glosarioItems.find(g => g.id === nm.glosario_id);
      if (glosarioItem) {
        nm.nombre_glosario = glosarioItem.nombre;
        nm.rubro_id = glosarioItem.rubro_id;
        nm.unidad = glosarioItem.unidad;
      }
    },
    corregirMapeado(item) {
      // Cuando el usuario cambia el select en un ítem ya mapeado (para corregir match incorrecto)
      const glosarioItem = this.glosarioItems.find(g => g.id === item.glosario_id);
      if (glosarioItem) {
        item.nombre_glosario = glosarioItem.nombre;
        item.rubro_id = glosarioItem.rubro_id;
        item.rubro_nombre = glosarioItem.rubro?.nombre || item.rubro_nombre;
        item.unidad = glosarioItem.unidad;
        item.confianza = 100;
      }
    },
    async rechazarMapeado(item, idx) {
      // El match era incorrecto: agregar el material del archivo al glosario como nuevo y moverlo a la sección violeta
      item._agregando = true;
      try {
        const res = await api.post("/notas-pedido/agregar-glosario-item", {
          nombre: item.descripcion_excel,
          unidad: item.unidad || "un",
        });
        // Remover de mapeados
        this.excelModal.preview.items_mapeados.splice(idx, 1);
        // Inicializar array si no existe
        if (!this.excelModal.preview.items_auto_agregados) {
          this.excelModal.preview.items_auto_agregados = [];
        }
        // Agregar a la sección violeta
        this.excelModal.preview.items_auto_agregados.push({
          glosario_id: res.data.glosario_id,
          nombre_glosario: res.data.nombre_glosario,
          rubro_id: res.data.rubro_id,
          rubro_nombre: res.data.rubro_nombre,
          unidad: res.data.unidad,
          cantidad: item.cantidad,
          descripcion_excel: item.descripcion_excel,
          confianza: 0,
          auto_agregado: true,
        });
        // Actualizar lista de glosario local
        const glosarioRes = await api.get("/glosario/activos");
        this.glosarioItems = glosarioRes.data || [];
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al agregar al glosario.");
        item._agregando = false;
      }
    },
    cargarItemsAlFormulario() {
      const nuevos = [];
      // Ítems mapeados (ya en glosario)
      for (const item of (this.excelModal.preview.items_mapeados || [])) {
        if (!item.cantidad || item.cantidad <= 0) continue;
        nuevos.push({
          glosario_id: item.glosario_id,
          descripcion: item.nombre_glosario,
          rubro_id: item.rubro_id,
          cantidad: item.cantidad,
          unidad: item.unidad,
          observaciones: "",
        });
      }
      // Ítems auto-agregados al glosario
      for (const item of (this.excelModal.preview.items_auto_agregados || [])) {
        if (!item.cantidad || item.cantidad <= 0) continue;
        nuevos.push({
          glosario_id: item.glosario_id,
          descripcion: item.nombre_glosario,
          rubro_id: item.rubro_id,
          cantidad: item.cantidad,
          unidad: item.unidad,
          observaciones: "",
        });
      }
      // Ítems no mapeados con asignación manual
      for (const nm of (this.excelModal.preview.items_no_mapeados || [])) {
        if (!nm.glosario_id || !nm.cantidad || nm.cantidad <= 0) continue;
        const g = this.glosarioItems.find(gi => gi.id === nm.glosario_id);
        if (!g) continue;
        nuevos.push({
          glosario_id: g.id,
          descripcion: g.nombre,
          rubro_id: g.rubro_id,
          cantidad: nm.cantidad,
          unidad: g.unidad,
          observaciones: "",
        });
      }
      if (!nuevos.length) { this.toast.warning("No hay ítems para agregar."); return; }
      this.form.items.push(...nuevos);
      this.toast.success(`${nuevos.length} ítem(s) cargado(s) al formulario.`);
      this.cerrarModalExcel();
    },
    // ───────────────────────────────────────────────────────────────
    cancelar() {
      if (this.obraId) {
        this.$router.push({ name: "NotasPedidoObra", params: { obraId: this.obraId } });
      } else {
        this.$router.back();
      }
    },
    async guardar() {
      if (!this.form.fecha || !this.form.obra_id) {
        this.toast.warning("Completá fecha y obra.");
        return;
      }
      if (this.form.items.length === 0) {
        this.toast.warning("Agregá al menos un ítem.");
        return;
      }
      for (const item of this.form.items) {
        if (!item.glosario_id || !item.cantidad || !item.unidad) {
          this.toast.warning("Seleccioná el material y completá cantidad y unidad en cada ítem.");
          return;
        }
      }
      this.loading = true;
      try {
        const payload = {
          ...this.form,
          items: this.form.items.map(i => ({
            rubro_id: i.rubro_id,
            descripcion: i.descripcion,
            cantidad: i.cantidad,
            unidad: i.unidad,
            observaciones: i.observaciones || "",
          })),
        };

        if (this.esEdicion) {
          await api.put(`/notas-pedido/${this.notaId}`, payload);
          this.toast.success("Nota actualizada correctamente.");
          if (this.obraId) {
            this.$router.push({ name: "NotaPedidoDetalleObra", params: { obraId: this.obraId, notaId: this.notaId } });
          } else {
            this.$router.push({ name: "NotaPedidoDetalle", params: { notaId: this.notaId } });
          }
        } else {
          const res = await api.post("/notas-pedido", payload);
          this.toast.success(`Nota de pedido ${res.data?.numero || ""} creada.`);
          if (this.obraId) {
            this.$router.push({ name: "NotaPedidoDetalleObra", params: { obraId: this.obraId, notaId: res.data.id } });
          } else {
            this.$router.push({ name: "NotaPedidoDetalle", params: { notaId: res.data.id } });
          }
        }
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al guardar.");
      } finally { this.loading = false; }
    },
  },
  async mounted() {
    await this.cargarDatos();
    if (this.esEdicion) {
      await this.cargarNota();
    } else {
      // Mostrar el próximo número de nota que se va a asignar
      try {
        const res = await api.get("/notas-pedido/proximo-numero");
        this.form.numero = res.data.numero;
      } catch { /* si falla, el backend igual lo genera al guardar */ }
      if (this.form.items.length === 0) this.agregarItem();
    }
  },
};
</script>

<style scoped>
.modal-overlay {
  position: fixed; inset: 0; background: rgba(0,0,0,0.55); z-index: 1000;
  display: flex; align-items: center; justify-content: center; padding: 16px;
}
.modal-box {
  background: var(--color-surface); border-radius: 14px; padding: 28px 32px;
  width: 100%; max-width: 760px; max-height: 90vh; overflow-y: auto;
  box-shadow: 0 8px 40px rgba(0,0,0,0.35);
}
.modal-title { font-size: 1.05rem; font-weight: 700; color: var(--color-accent); margin-bottom: 14px; }
.drop-zone {
  border: 2px dashed var(--color-accent); border-radius: 10px; padding: 28px;
  text-align: center; cursor: pointer; transition: background 0.2s;
}
.drop-zone:hover { background: rgba(var(--accent-rgb),0.06); }
.conf-badge { padding: 2px 7px; border-radius: 999px; font-size: 0.75rem; font-weight: 700; }
.conf-verde { background: #dcfce7; color: #16a34a; }
.conf-amarillo { background: #fef9c3; color: #a16207; }
.conf-rojo { background: #fee2e2; color: #dc2626; }
.item-row {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  padding: 12px;
  background: var(--color-surface-2);
  border-radius: 8px;
  margin-bottom: 10px;
}
.rubro-badge {
  padding: 8px 12px;
  background: rgba(var(--accent-rgb), 0.08);
  color: var(--color-accent);
  border: 1.5px solid rgba(var(--accent-rgb), 0.15);
  border-radius: 8px;
  font-size: 0.82rem;
  font-weight: 600;
  min-height: 38px;
  display: flex;
  align-items: center;
}
</style>
