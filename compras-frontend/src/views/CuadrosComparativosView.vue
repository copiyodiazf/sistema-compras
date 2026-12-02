<template>
  <div :class="{ 'print-single-rubro': rubroPrintKey }">
    <div class="card" style="margin-bottom:16px;">
      <div class="card-title" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
        <span>📦 Cuadros Comparativos — {{ obraId ? obrasNombre : 'Todas las obras' }}</span>
        <div style="display:flex; gap:8px; align-items:center;">
          <span style="font-size:0.85rem; color:var(--color-text-muted);">{{ notas.length }} nota(s) aprobada(s)</span>
        </div>
      </div>

      <div v-if="loading" style="text-align:center; padding:40px;">
        <i class="fas fa-spinner fa-spin fa-2x"></i>
      </div>

      <div v-else-if="notas.length === 0" style="text-align:center; color:var(--color-text-muted); padding:40px;">
        No hay notas aprobadas pendientes de cotización.
      </div>

      <div v-else id="contenido-imprimible">
        <!-- Header visible solo al imprimir/exportar PDF -->
        <EncabezadoImpreso titulo="Cuadro comparativo de cotizaciones" :subtitulo="rubroPrintNombre || ''">
          <div><span>Obra</span> {{ obraId ? obrasNombre : 'Todas las obras' }}</div>
        </EncabezadoImpreso>

        <div v-for="nota in notas" :key="nota.nota_id"
             :class="['nota-section', { 'nota-con-activo': notaTieneRubroActivo(nota.nota_id) }]">
          <div class="nota-header">
            <span class="nota-titulo">📋 Nota N° {{ nota.nota_numero }}</span>
            <span v-if="nota.nota_obra_nombre && !obraId" class="badge badge-gray" style="font-size:0.8rem;">{{ nota.nota_obra_nombre }}</span>
            <span class="badge badge-green">Aprobada</span>
            <span style="font-size:0.82rem; color:var(--color-text-muted);">{{ nota.total_cotizaciones }} cotización(es)</span>
            <!-- A quiénes se les pidió por WhatsApp y todavía no contestaron. -->
            <span v-if="(nota.esperando || []).length" class="esperando no-print">
              Esperando respuesta de: {{ nota.esperando.join(", ") }}
            </span>
          </div>

          <div v-for="(rubro, ri) in nota.rubros" :key="rubro.rubro_id"
               :class="['rubro-section', { 'rubro-print-activo': rubroPrintKey === nota.nota_id + '-' + rubro.rubro_id }]">
            <div class="rubro-header">
              <span class="badge badge-gray" style="font-size:0.9rem;">Nota {{ nota.nota_numero }}{{ String.fromCharCode(65 + ri) }}</span>
              <strong style="color:var(--color-accent);">{{ rubro.rubro_nombre }}</strong>
              <span style="font-size:0.82rem; color:var(--color-text-muted);">{{ rubro.items.length }} ítem(s)</span>
              <div class="no-print" style="display:flex; gap:6px; margin-left:auto;">
                <button class="btn-action btn-info"
                  style="font-size:0.78rem; padding:5px 12px;"
                  @click="imprimirRubro(nota.nota_id, rubro.rubro_id, nota.nota_numero, ri, rubro.rubro_nombre)">
                  <i class="fas fa-file-pdf"></i> PDF
                </button>
                <button class="btn-action btn-proveedores"
                  style="font-size:0.78rem; padding:5px 12px;"
                  @click="abrirModalCarga(nota.nota_id, rubro)">
                  <i class="fas fa-file-upload"></i> Cargar presupuesto
                </button>
              </div>
            </div>

            <div v-if="rubro.items.length === 0" style="color:var(--color-text-muted); padding:12px;">Sin ítems.</div>
            <div v-else style="overflow-x:auto;">
              <table class="tabla-comparativo">
                <thead>
                  <tr>
                    <th class="th-item">Material</th>
                    <th class="th-item">Cant.</th>
                    <th v-for="prov in proveedoresParaRubro(nota.nota_id, rubro.rubro_id)" :key="prov.id" class="th-proveedor">
                      <div>{{ prov.nombre }}</div>
                      <div v-if="prov.adjudicado" style="font-size:0.68rem; color:#4ade80;">✓ ADJUDICADO</div>
                      <div style="font-size:0.7rem; margin-top:2px; opacity:0.85;">
                        <span v-if="getCotizacionInfo(nota.nota_id, prov.id)?.tiene_iva" class="badge-iva iva-si">IVA discriminado</span>
                        <span v-else-if="getCotizacionInfo(nota.nota_id, prov.id)" class="badge-iva iva-no">c/IVA incluido</span>
                      </div>
                    </th>
                    <th v-for="n in Math.max(0, 3 - proveedoresParaRubro(nota.nota_id, rubro.rubro_id).length)"
                        :key="'empty-'+n" class="th-proveedor" style="opacity:0.35;">
                      Proveedor {{ proveedoresParaRubro(nota.nota_id, rubro.rubro_id).length + n }}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="item in rubro.items" :key="item.item_id">
                    <td class="td-desc">{{ item.descripcion }}</td>
                    <td class="td-cant">{{ item.cantidad }} {{ item.unidad }}</td>
                    <td v-for="prov in proveedoresParaRubro(nota.nota_id, rubro.rubro_id)" :key="prov.id" class="td-precio">
                      <div v-if="getPrecio(item, prov.id) !== null"
                           :class="['precio-cell', { 'precio-minimo': getPrecio(item, prov.id)?.es_minimo }]">
                        <div class="precio-unit">{{ formatMonto(getPrecio(item, prov.id)?.total) }}</div>
                        <div class="precio-formula">
                          {{ getPrecio(item, prov.id)?.cantidad ?? item.cantidad }}{{ item.unidad }} × {{ formatMonto(getPrecio(item, prov.id)?.precio_unitario) }}
                        </div>
                        <div v-if="getPrecio(item, prov.id)?.es_minimo" class="minimo-tag">✓ Menor precio</div>
                        <div v-if="getPrecio(item, prov.id)?.observaciones" class="obs-tag"
                             :title="getPrecio(item, prov.id)?.observaciones">
                          <i class="fas fa-comment-alt"></i> {{ getPrecio(item, prov.id)?.observaciones }}
                        </div>
                      </div>
                      <div v-else class="precio-cell no-cotiza-cell">
                        <!-- Precio mínimo de otras empresas como referencia -->
                        <template v-if="getPrecioMinOtros(item, prov.id)">
                          <div class="precio-unit no-cotiza-monto">
                            {{ formatMonto(getPrecioMinOtros(item, prov.id).total) }}
                          </div>
                          <div class="precio-formula" style="opacity:0.6;">
                            {{ item.cantidad }} {{ item.unidad }} × {{ formatMonto(getPrecioMinOtros(item, prov.id).precio_unitario) }}
                          </div>
                          <div class="no-cotiza-tag">No cotiza · mín. otras</div>
                        </template>
                        <!-- Input para carga manual (oculto al imprimir) -->
                        <input type="number"
                          :value="getPrecioInput(nota.nota_id, rubro.rubro_id, item.item_id, prov.id)"
                          @input="setPrecioInput(nota.nota_id, rubro.rubro_id, item.item_id, prov.id, $event.target.value)"
                          min="0" step="0.01" placeholder="$0.00" class="input-precio no-print" />
                        <span v-if="!getPrecioMinOtros(item, prov.id)" class="no-print" style="font-size:0.7rem; color:var(--color-text-muted);">s/IVA</span>
                      </div>
                    </td>
                    <td v-for="n in Math.max(0, 3 - proveedoresParaRubro(nota.nota_id, rubro.rubro_id).length)"
                        :key="'ec-'+n" class="td-precio"><div class="precio-sin-prov">—</div></td>
                  </tr>
                </tbody>
                <tfoot>
                  <!-- Subtotal s/IVA -->
                  <tr class="fila-total">
                    <td colspan="2"><strong>Subtotal s/IVA</strong></td>
                    <td v-for="prov in proveedoresParaRubro(nota.nota_id, rubro.rubro_id)"
                        :key="'sub-'+prov.id" class="td-precio" style="text-align:center;">
                      <strong style="color:var(--color-accent); font-size:0.95rem;">
                        {{ formatMonto(subtotalParaFooter(nota.nota_id, rubro.rubro_id, rubro.items, prov.id)) }}
                      </strong>
                    </td>
                    <td v-for="n in Math.max(0, 3 - proveedoresParaRubro(nota.nota_id, rubro.rubro_id).length)" :key="'tsub-'+n"></td>
                  </tr>
                  <!-- IVA 21% -->
                  <tr class="fila-total fila-iva">
                    <td colspan="2" style="color:#b45309; font-size:0.88rem;">IVA 21%</td>
                    <td v-for="prov in proveedoresParaRubro(nota.nota_id, rubro.rubro_id)"
                        :key="'iva-'+prov.id" class="td-precio" style="text-align:center; color:#b45309; font-size:0.88rem;">
                      {{ formatMonto(subtotalParaFooter(nota.nota_id, rubro.rubro_id, rubro.items, prov.id) * getIvaPct(nota.nota_id, prov.id) / 100) }}
                    </td>
                    <td v-for="n in Math.max(0, 3 - proveedoresParaRubro(nota.nota_id, rubro.rubro_id).length)" :key="'tivan-'+n"></td>
                  </tr>
                  <!-- Total c/IVA -->
                  <tr class="fila-total">
                    <td colspan="2"><strong>Total c/IVA</strong></td>
                    <td v-for="prov in proveedoresParaRubro(nota.nota_id, rubro.rubro_id)"
                        :key="'totiva-'+prov.id" class="td-precio" style="text-align:center;">
                      <strong style="color:var(--color-accent); font-size:0.95rem;">
                        {{ formatMonto(subtotalParaFooter(nota.nota_id, rubro.rubro_id, rubro.items, prov.id) * (1 + getIvaPct(nota.nota_id, prov.id) / 100)) }}
                      </strong>
                    </td>
                    <td v-for="n in Math.max(0, 3 - proveedoresParaRubro(nota.nota_id, rubro.rubro_id).length)" :key="'ttotiva-'+n"></td>
                  </tr>
                  <!-- Total con descuento -->
                  <tr class="fila-footer-input">
                    <td colspan="2" style="font-size:0.88rem; font-weight:600;">Total con descuento</td>
                    <td v-for="prov in proveedoresParaRubro(nota.nota_id, rubro.rubro_id)"
                        :key="'tdesc-'+prov.id" class="td-precio" style="text-align:center;">
                      <input type="number" class="input-footer"
                        :value="getFooterVal(nota.nota_id, rubro.rubro_id, prov.id, 'desc')"
                        @input="setFooterVal(nota.nota_id, rubro.rubro_id, prov.id, 'desc', $event.target.value)"
                        placeholder="$" min="0" step="0.01" />
                    </td>
                    <td v-for="n in Math.max(0, 3 - proveedoresParaRubro(nota.nota_id, rubro.rubro_id).length)" :key="'tdescn-'+n"></td>
                  </tr>
                  <!-- Forma de pago -->
                  <tr class="fila-footer-input">
                    <td colspan="2" style="font-size:0.88rem; font-weight:600;">Forma de pago</td>
                    <td v-for="prov in proveedoresParaRubro(nota.nota_id, rubro.rubro_id)"
                        :key="'tfp-'+prov.id" class="td-precio" style="text-align:center;">
                      <input type="text" class="input-footer-text"
                        :value="getFooterVal(nota.nota_id, rubro.rubro_id, prov.id, 'fp')"
                        @input="setFooterVal(nota.nota_id, rubro.rubro_id, prov.id, 'fp', $event.target.value)"
                        placeholder="Efectivo, transferencia..." />
                    </td>
                    <td v-for="n in Math.max(0, 3 - proveedoresParaRubro(nota.nota_id, rubro.rubro_id).length)" :key="'tfpn-'+n"></td>
                  </tr>
                  <!-- Observaciones -->
                  <tr class="fila-footer-input">
                    <td colspan="2" style="font-size:0.88rem; font-weight:600;">Observaciones</td>
                    <td v-for="prov in proveedoresParaRubro(nota.nota_id, rubro.rubro_id)"
                        :key="'tobs-'+prov.id" class="td-precio" style="text-align:center;">
                      <input type="text" class="input-footer-text"
                        :value="getFooterVal(nota.nota_id, rubro.rubro_id, prov.id, 'obs')"
                        @input="setFooterVal(nota.nota_id, rubro.rubro_id, prov.id, 'obs', $event.target.value)"
                        placeholder="Observaciones..." />
                    </td>
                    <td v-for="n in Math.max(0, 3 - proveedoresParaRubro(nota.nota_id, rubro.rubro_id).length)" :key="'tobsn-'+n"></td>
                  </tr>
                  <!-- Adjudicar -->
                  <tr class="fila-total">
                    <td colspan="2"></td>
                    <td v-for="prov in proveedoresParaRubro(nota.nota_id, rubro.rubro_id)"
                        :key="'adj-'+prov.id" class="td-precio no-print" style="text-align:center;">
                      <button v-if="!prov.adjudicado" class="btn-adjudicar"
                        @click="adjudicar(nota.nota_id, rubro.rubro_id, prov.id)" :disabled="loadingAdjudicacion">
                        ✓ Adjudicar
                      </button>
                      <span v-else class="badge badge-green" style="font-size:0.72rem;">Adjudicado</span>
                    </td>
                    <td v-for="n in Math.max(0, 3 - proveedoresParaRubro(nota.nota_id, rubro.rubro_id).length)" :key="'tadjn-'+n"></td>
                  </tr>
                </tfoot>
              </table>
              <div class="no-print" style="display:flex; gap:10px; margin-top:10px; padding:0 2px; flex-wrap:wrap;">
                <button class="btn-action btn-proveedores" style="font-size:0.82rem; padding:7px 14px;"
                  @click="guardarPrecios(nota.nota_id, rubro)" :disabled="loadingGuardar">
                  <i class="fas fa-save"></i> Guardar precios manuales
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ── MODAL CARGA DE PRESUPUESTO ────────────────────── -->
    <div v-if="modal.visible" class="modal-overlay" @click.self="cerrarModal">
      <div class="modal-box">

        <!-- PASO 1 -->
        <div v-if="modal.paso === 1">
          <div class="modal-title">📎 Cargar presupuesto de proveedor</div>
          <p style="font-size:0.85rem; color:var(--color-text-muted); margin-bottom:16px;">
            Rubro: <strong>{{ modal.rubroNombre }}</strong>
          </p>
          <div class="form-group">
            <label>Proveedor *</label>
            <select v-model="modal.proveedor_id">
              <option value="">Seleccionar proveedor</option>
              <option v-for="p in proveedores" :key="p.id" :value="p.id">{{ p.nombre }}</option>
            </select>
          </div>
          <div class="form-group">
            <label>Archivos del proveedor * <small style="color:var(--color-text-muted);">(uno o más — Excel, PDF o imagen)</small></label>
            <div class="drop-zone" @click="$refs.fileInput.click()" @dragover.prevent @drop.prevent="onDrop">
              <i :class="['fas', modal.archivos.length ? 'fa-file-check' : 'fa-file-upload']"
                 style="font-size:2rem; color:var(--color-accent); margin-bottom:8px; display:block;"></i>
              <div v-if="modal.archivos.length">
                <div v-for="(f, i) in modal.archivos" :key="i" style="font-size:0.85rem;">📄 {{ f.name }}</div>
              </div>
              <div v-else style="color:var(--color-text-muted);">Click o arrastrá uno o más archivos aquí<br><small>.xlsx · .pdf · .jpg · .png</small></div>
            </div>
            <input ref="fileInput" type="file" accept=".xlsx,.xls,.pdf,.jpg,.jpeg,.png,.webp" multiple style="display:none;" @change="onFileChange" />
          </div>
          <div style="display:flex; gap:10px; margin-top:16px;">
            <button class="btn-action btn-proveedores" style="flex:1;"
              @click="procesarArchivo" :disabled="modal.cargando || !modal.proveedor_id || !modal.archivos.length">
              <span v-if="modal.cargando"><i class="fas fa-spinner fa-spin"></i> Procesando con IA... puede tardar unos segundos</span>
              <span v-else><i class="fas fa-search"></i> Procesar {{ modal.archivos.length > 1 ? modal.archivos.length + ' archivos' : 'archivo' }}</span>
            </button>
            <button class="btn-action" style="background:#6b7280;" @click="cerrarModal">Cancelar</button>
          </div>
        </div>

        <!-- PASO 2 -->
        <div v-if="modal.paso === 2">
          <div class="modal-title">📊 Revisá los precios detectados
            <span v-if="modal.preview.archivos_procesados > 1" style="font-size:0.78rem; font-weight:500; color:var(--color-text-muted); margin-left:8px;">
              ({{ modal.preview.archivos_procesados }} archivos combinados)
            </span>
          </div>

          <div :class="['banner-iva', modal.preview.tiene_iva ? 'banner-iva-si' : 'banner-iva-no']">
            <span v-if="modal.preview.tiene_iva">⚠️ Precios SIN IVA — IVA discriminado al {{ modal.porcentaje_iva }}%</span>
            <span v-else>✅ Precios CON IVA incluido</span>
            <select v-model="modal.preview.tiene_iva" @change="recalcularIVA" class="select-iva">
              <option :value="false">Con IVA incluido</option>
              <option :value="true">IVA discriminado</option>
            </select>
          </div>

          <div v-if="modal.preview.items_mapeados.length">
            <h4 style="color:var(--color-accent); margin:12px 0 8px;">✓ Ítems reconocidos ({{ modal.preview.items_mapeados.length }})</h4>
            <div style="overflow-x:auto; max-height:300px; overflow-y:auto;">
              <table class="tabla-preview">
                <thead>
                  <tr>
                    <th>Material (nota)</th>
                    <th>En archivo</th>
                    <th>%</th>
                    <th style="text-align:center;">Cant.</th>
                    <th>Precio s/IVA</th>
                    <th>Subtotal s/IVA</th>
                    <th>Precio c/IVA</th>
                    <th>Obs.</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(item, idx) in modal.preview.items_mapeados" :key="idx">
                    <td>{{ item.descripcion_nota }}</td>
                    <td style="color:var(--color-text-muted); font-size:0.82rem;">{{ item.descripcion_archivo }}</td>
                    <td style="text-align:center;">
                      <span :class="['badge-confianza', item.confianza >= 80 ? 'conf-alta' : item.confianza >= 60 ? 'conf-media' : 'conf-baja']">
                        {{ item.confianza }}%
                      </span>
                    </td>
                    <td style="text-align:center;">
                      <input type="number" v-model.number="item.cantidad" min="0.001" step="any"
                        @change="recalcularItem(item)" class="input-precio-sm" style="width:60px;" />
                    </td>
                    <td>
                      <input type="number" v-model.number="item.precio_unitario" min="0" step="0.01"
                        @change="recalcularItem(item)" class="input-precio-sm" />
                    </td>
                    <td style="text-align:center; font-size:0.85rem; font-weight:600; color:var(--color-accent);">
                      {{ formatMonto(Math.round(Number(item.precio_unitario) * Number(item.cantidad || 1) * 100) / 100) }}
                    </td>
                    <td style="text-align:center; font-size:0.85rem; color:var(--color-text-muted);">
                      {{ formatMonto(item.precio_con_iva ? Math.round(item.precio_con_iva * Number(item.cantidad || 1) * 100) / 100 : null) }}
                    </td>
                    <td>
                      <input type="text" v-model="item.observaciones" placeholder="Obs..." class="input-obs" />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div v-if="modal.preview.items_no_mapeados.length" style="margin-top:12px;">
            <h4 style="color:#b45309; margin-bottom:8px;">
              ⚠️ No reconocidos ({{ modal.preview.items_no_mapeados.length }}) — se agregarán como nuevos ítems
            </h4>
            <div v-for="(nm, idx) in modal.preview.items_no_mapeados" :key="idx" class="no-mapeado-row" style="flex-direction:column; align-items:flex-start; gap:6px;">
              <!-- Fila superior: precio + controles -->
              <div style="display:flex; align-items:center; gap:10px; width:100%; flex-wrap:wrap;">
                <strong style="font-size:0.88rem; color:var(--color-accent);">{{ formatMonto(nm.precio_sin_iva) }}</strong>
                <label style="display:flex; align-items:center; gap:5px; font-size:0.82rem; cursor:pointer; margin-left:auto;">
                  <input type="checkbox" v-model="nm.incluir" style="cursor:pointer;" />
                  Agregar a la nota
                </label>
                <select v-model="nm.asignar_a" style="font-size:0.8rem; padding:3px 6px; border-radius:5px; border:1px solid rgba(var(--accent-rgb),0.2);" title="O asignar a ítem existente">
                  <option value="">Nuevo ítem</option>
                  <option v-for="ni in modal.preview.nota_items" :key="ni.id" :value="ni.id">→ {{ ni.descripcion }}</option>
                </select>
              </div>
              <!-- Fila inferior: campos editables del nuevo ítem -->
              <div v-if="nm.incluir && !nm.asignar_a" style="display:flex; gap:6px; align-items:center; flex-wrap:wrap; width:100%;">
                <span style="font-size:0.75rem; color:var(--color-text-muted); white-space:nowrap;">Descripción:</span>
                <input type="text" v-model="nm.descripcion_nueva" placeholder="Descripción del ítem" class="input-footer-text" style="flex:1; min-width:150px;" />
                <span style="font-size:0.75rem; color:var(--color-text-muted); white-space:nowrap;">Cant.:</span>
                <input type="number" v-model.number="nm.cantidad_nueva" min="0.001" step="any" class="input-footer" style="width:70px;" />
                <span style="font-size:0.75rem; color:var(--color-text-muted); white-space:nowrap;">Un.:</span>
                <input type="text" v-model="nm.unidad_nueva" placeholder="un" class="input-footer-text" style="width:55px;" />
              </div>
            </div>
          </div>

          <div style="display:flex; gap:10px; margin-top:20px; flex-wrap:wrap;">
            <button class="btn-action btn-create-obra" style="flex:1;"
              @click="confirmarImportacion" :disabled="modal.guardando">
              <span v-if="modal.guardando"><i class="fas fa-spinner fa-spin"></i> Guardando...</span>
              <span v-else><i class="fas fa-check"></i> Confirmar y guardar</span>
            </button>
            <button class="btn-action" style="background:#6b7280;" @click="modal.paso = 1">← Volver</button>
            <button class="btn-action" style="background:#6b7280;" @click="cerrarModal">Cancelar</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { empresa } from "../config/empresa.js";
import EncabezadoImpreso from "../components/EncabezadoImpreso.vue";
import { imprimirApaisado } from "../utils/impresion.js";

export default {
  name: "CuadrosComparativosView",
  components: { EncabezadoImpreso },
  props: ["obraId"],
  setup() { return { toast: useToast(), empresa }; },
  data() {
    return {
      notas: [],
      proveedores: [],
      cotizacionesInfo: {},
      loading: true,
      loadingGuardar: false,
      loadingAdjudicacion: false,
      preciosInput: {},
      footerData: {},
      rubroPrintKey: null,
      rubroPrintNombre: null,
      modal: {
        visible: false, paso: 1, notaId: null, rubroId: null, rubroNombre: "",
        proveedor_id: "", archivos: [], cargando: false, guardando: false,
        porcentaje_iva: 21,
        preview: { tiene_iva: false, items_mapeados: [], items_no_mapeados: [], nota_items: [] },
      },
    };
  },
  computed: {
    obrasNombre() {
      const nota = this.notas[0];
      return nota?.nota_obra_nombre || `Obra ${this.obraId}`;
    },
    fechaHoy() {
      return new Date().toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" });
    },
  },
  watch: {
    obraId() { this.cargarDatos(); },
  },
  methods: {
    formatMonto(v) {
      if (v === null || v === undefined || v === "" || Number(v) === 0) return "—";
      return `$${Number(v).toLocaleString("es-AR", { minimumFractionDigits: 2 })}`;
    },
    async cargarDatos() {
      this.loading = true;
      try {
        const url = this.obraId
          ? `/cotizaciones/todas-aprobadas?obra_id=${this.obraId}`
          : "/cotizaciones/todas-aprobadas";
        const [notasRes, provRes] = await Promise.all([
          api.get(url),
          api.get("/proveedores"),
        ]);
        this.notas = notasRes.data || [];
        this.proveedores = (provRes.data || []).filter(p => p.activo);
        // Cargar info IVA de cotizaciones existentes
        for (const nota of this.notas) {
          const cotRes = await api.get(`/cotizaciones/nota/${nota.nota_id}`);
          for (const cot of cotRes.data || []) {
            this.cotizacionesInfo[`${nota.nota_id}-${cot.proveedor_id}`] = {
              tiene_iva: cot.tiene_iva,
              porcentaje_iva: cot.porcentaje_iva,
            };
          }
        }
      } catch { this.toast.error("Error al cargar los cuadros comparativos."); }
      finally { this.loading = false; }
    },
    proveedoresParaRubro(notaId, rubroId) {
      const nota = this.notas.find(n => n.nota_id === notaId);
      const rubro = nota?.rubros?.find(r => r.rubro_id === rubroId);
      return rubro?.proveedores || [];
    },
    getPrecio(item, proveedorId) {
      return item.precios?.find(p => p.proveedor_id === proveedorId && p.precio_unitario !== null) || null;
    },
    // Retorna el precio más bajo entre los proveedores que SÍ cotizaron este ítem
    getPrecioMinOtros(item, excluirProvId) {
      const precios = (item.precios || []).filter(
        p => p.proveedor_id !== excluirProvId && p.precio_unitario > 0
      );
      if (!precios.length) return null;
      return precios.reduce((min, p) =>
        Number(p.precio_unitario) < Number(min.precio_unitario) ? p : min
      );
    },
    getCotizacionInfo(notaId, provId) {
      return this.cotizacionesInfo[`${notaId}-${provId}`] || null;
    },
    totalPorProveedor(items, proveedorId) {
      return items.reduce((sum, item) => {
        const p = item.precios?.find(p => p.proveedor_id === proveedorId);
        return sum + (p?.total || 0);
      }, 0);
    },
    getPrecioInput(notaId, rubroId, itemId, provId) {
      return this.preciosInput[`${notaId}-${rubroId}-${itemId}-${provId}`] || "";
    },
    setPrecioInput(notaId, rubroId, itemId, provId, valor) {
      this.preciosInput[`${notaId}-${rubroId}-${itemId}-${provId}`] = valor;
    },
    async guardarPrecios(notaId, rubro) {
      const porProveedor = {};
      for (const item of rubro.items) {
        for (const prov of rubro.proveedores) {
          const key = `${notaId}-${rubro.rubro_id}-${item.item_id}-${prov.id}`;
          const valor = this.preciosInput[key];
          if (valor && Number(valor) > 0) {
            if (!porProveedor[prov.id]) porProveedor[prov.id] = [];
            porProveedor[prov.id].push({ nota_pedido_item_id: item.item_id, precio_unitario: Number(valor), total: Number(valor) * item.cantidad });
          }
        }
      }
      if (!Object.keys(porProveedor).length) { this.toast.warning("No hay precios para guardar."); return; }
      this.loadingGuardar = true;
      try {
        // Cada proveedor tiene una cotización por nota: el servidor completa la
        // suya con estos precios (antes se creaba otra cada vez). Sin fecha: la
        // pone el servidor con el día de Argentina (con la de la computadora
        // en UTC, después de las 21 salía la de mañana).
        for (const [provId, items] of Object.entries(porProveedor)) {
          await api.post(`/cotizaciones/nota/${notaId}`, { proveedor_id: Number(provId), items });
        }
        this.toast.success("Precios guardados.");
        await this.cargarDatos();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al guardar.");
      } finally { this.loadingGuardar = false; }
    },
    async adjudicar(notaId, rubroId, proveedorId) {
      const nota = this.notas.find(n => n.nota_id === notaId);
      const rubro = nota?.rubros?.find(r => r.rubro_id === rubroId);
      let cotizacionId = null;
      for (const item of rubro?.items || []) {
        const precio = item.precios?.find(p => p.proveedor_id === proveedorId);
        if (precio?.cotizacion_id) { cotizacionId = precio.cotizacion_id; break; }
      }
      if (!cotizacionId) { this.toast.warning("No se encontró la cotización."); return; }
      if (!confirm("¿Adjudicar la compra de este rubro al proveedor seleccionado?")) return;
      this.loadingAdjudicacion = true;
      try {
        // Solo este rubro: antes se adjudicaba la nota entera y se perdía la
        // adjudicación de los otros rubros.
        const { data } = await api.put(`/cotizaciones/${cotizacionId}/adjudicar`, { rubro_id: rubroId });
        this.toast.success(data?.message || "Adjudicación guardada.");
        await this.cargarDatos();
      } catch (err) { this.toast.error(err.response?.data?.message || "Error al adjudicar."); }
      finally { this.loadingAdjudicacion = false; }
    },

    // ── Modal ────────────────────────────────────────────────────
    abrirModalCarga(notaId, rubro) {
      this.modal = {
        visible: true, paso: 1, notaId, rubroId: rubro.rubro_id,
        rubroNombre: rubro.rubro_nombre, proveedor_id: "", archivos: [],
        cargando: false, guardando: false, porcentaje_iva: 21,
        preview: { tiene_iva: false, items_mapeados: [], items_no_mapeados: [], nota_items: [] },
      };
    },
    cerrarModal() { this.modal.visible = false; },
    onFileChange(e) { this.modal.archivos = Array.from(e.target.files); },
    onDrop(e) { this.modal.archivos = Array.from(e.dataTransfer.files); },
    async procesarArchivo() {
      if (!this.modal.proveedor_id || !this.modal.archivos.length) return;
      this.modal.cargando = true;
      try {
        const formData = new FormData();
        for (const archivo of this.modal.archivos) formData.append("archivos", archivo);
        formData.append("proveedor_id", this.modal.proveedor_id);
        const res = await api.post(
          `/cotizaciones/nota/${this.modal.notaId}/importar-archivo`,
          formData,
          { headers: { "Content-Type": "multipart/form-data" }, timeout: 120000 }
        );
        this.modal.preview = res.data;
        this.modal.porcentaje_iva = res.data.porcentaje_iva || 21;
        // Inicializar campos para items no mapeados (se agregarán como nuevos ítems por defecto)
        for (const nm of this.modal.preview.items_no_mapeados) {
          nm.asignar_a = "";
          nm.incluir = true;
          nm.descripcion_nueva = nm.descripcion_archivo;
          nm.cantidad_nueva = 1;
          nm.unidad_nueva = "un";
        }
        this.modal.paso = 2;
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al procesar el archivo.");
      } finally { this.modal.cargando = false; }
    },
    recalcularIVA() {
      for (const item of this.modal.preview.items_mapeados) this.recalcularItem(item);
    },
    recalcularItem(item) {
      const p = Number(item.precio_unitario) || 0;
      if (this.modal.preview.tiene_iva) {
        item.precio_con_iva = Math.round(p * (1 + this.modal.porcentaje_iva / 100) * 100) / 100;
      } else {
        const pSinIva = Math.round(p / (1 + this.modal.porcentaje_iva / 100) * 100) / 100;
        item.precio_unitario = pSinIva;
        item.precio_con_iva = p;
      }
    },
    async confirmarImportacion() {
      const items = [];
      for (const item of this.modal.preview.items_mapeados) {
        if (!item.precio_unitario) continue;
        // Usar cantidad del presupuesto si está disponible, sino la de la nota
        const cantPres = Number(item.cantidad) || (this.modal.preview.nota_items?.find(i => i.id === item.nota_pedido_item_id)?.cantidad) || 1;
        items.push({
          nota_pedido_item_id: item.nota_pedido_item_id,
          precio_unitario: Number(item.precio_unitario),
          cantidad: cantPres,
          total: Math.round(Number(item.precio_unitario) * cantPres * 100) / 100,
          precio_con_iva: item.precio_con_iva || null,
          total_con_iva: item.precio_con_iva ? Math.round(item.precio_con_iva * cantPres * 100) / 100 : null,
          observaciones: item.observaciones || null,
        });
      }
      const items_nuevos = [];
      for (const nm of this.modal.preview.items_no_mapeados) {
        if (!nm.precio_sin_iva) continue;
        if (nm.asignar_a) {
          // Asignar a ítem existente de la nota
          const ni = this.modal.preview.nota_items?.find(i => i.id === nm.asignar_a);
          items.push({
            nota_pedido_item_id: nm.asignar_a,
            precio_unitario: nm.precio_sin_iva,
            total: Math.round(nm.precio_sin_iva * (ni?.cantidad || 1) * 100) / 100,
            precio_con_iva: nm.precio_con_iva || null,
            total_con_iva: nm.precio_con_iva ? Math.round(nm.precio_con_iva * (ni?.cantidad || 1) * 100) / 100 : null,
            observaciones: null,
          });
        } else if (nm.incluir && nm.descripcion_nueva?.trim()) {
          // Agregar como nuevo ítem de la nota
          const cant = Number(nm.cantidad_nueva) || 1;
          items_nuevos.push({
            descripcion: nm.descripcion_nueva.trim(),
            cantidad: cant,
            unidad: nm.unidad_nueva || "un",
            rubro_id: this.modal.rubroId,
            precio_unitario: nm.precio_sin_iva,
            precio_con_iva: nm.precio_con_iva || null,
            observaciones: null,
          });
        }
      }
      if (!items.length && !items_nuevos.length) { this.toast.warning("No hay ítems con precio para guardar."); return; }
      this.modal.guardando = true;
      try {
        await api.post(`/cotizaciones/nota/${this.modal.notaId}/confirmar-importacion`, {
          proveedor_id: Number(this.modal.proveedor_id),
          tiene_iva: this.modal.preview.tiene_iva,
          porcentaje_iva: this.modal.porcentaje_iva,
          items,
          items_nuevos,
        });
        const total = items.length + items_nuevos.length;
        this.toast.success(`Cotización cargada: ${total} ítem(s) guardados${items_nuevos.length ? ` (${items_nuevos.length} nuevo(s) agregado(s) a la nota)` : ""}.`);
        this.cerrarModal();
        await this.cargarDatos();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al guardar la cotización.");
      } finally { this.modal.guardando = false; }
    },
    getIvaPct(notaId, provId) {
      return this.getCotizacionInfo(notaId, provId)?.porcentaje_iva || 21;
    },
    subtotalParaFooter(notaId, rubroId, items, provId) {
      return items.reduce((sum, item) => {
        const p = item.precios?.find(pr => pr.proveedor_id === provId);
        if (p?.total) return sum + Number(p.total);
        const key = `${notaId}-${rubroId}-${item.item_id}-${provId}`;
        const manual = Number(this.preciosInput[key]) || 0;
        return sum + (manual > 0 ? manual * Number(item.cantidad) : 0);
      }, 0);
    },
    getFooterVal(notaId, rubroId, provId, tipo) {
      return this.footerData[`${notaId}-${rubroId}-${provId}-${tipo}`] || "";
    },
    setFooterVal(notaId, rubroId, provId, tipo, val) {
      this.footerData = { ...this.footerData, [`${notaId}-${rubroId}-${provId}-${tipo}`]: val };
    },
    async imprimirRubro(notaId, rubroId, notaNumero, ri, rubroNombre) {
      this.rubroPrintKey = `${notaId}-${rubroId}`;
      this.rubroPrintNombre = `Nota ${notaNumero}${String.fromCharCode(65 + ri)} — ${rubroNombre}`;
      await this.$nextTick();
      imprimirApaisado();
      this.rubroPrintKey = null;
      this.rubroPrintNombre = null;
    },
    notaTieneRubroActivo(notaId) {
      return this.rubroPrintKey?.startsWith(`${notaId}-`) || false;
    },
  },
  mounted() { this.cargarDatos(); },
};
</script>

<style scoped>
.nota-section { margin-bottom: 28px; }
.nota-header { display:flex; align-items:center; gap:12px; flex-wrap:wrap; margin-bottom:12px; padding:10px 14px; background:var(--color-surface-2); border-radius:8px; }
.esperando { font-size:0.8rem; font-weight:600; color:#b45309; background:#fef3c7; border-radius:999px; padding:3px 10px; }
.nota-titulo { font-weight:800; font-size:1rem; color:var(--color-accent); }
.rubro-section { margin-bottom:20px; border:1px solid rgba(var(--accent-rgb),0.12); border-radius:10px; overflow:hidden; }
.rubro-header { display:flex; align-items:center; gap:10px; padding:10px 14px; background:rgba(var(--accent-rgb),0.04); flex-wrap:wrap; }
.tabla-comparativo { width:100%; border-collapse:collapse; font-size:0.88rem; }
.tabla-comparativo th, .tabla-comparativo td { border:1px solid rgba(var(--accent-rgb),0.12); padding:8px 10px; vertical-align:middle; }
.th-item { background:var(--color-accent); color:#fff; font-weight:600; white-space:nowrap; min-width:100px; }
.th-proveedor { background:#1e3a8a; color:#fff; font-weight:600; text-align:center; min-width:160px; }
.td-desc { max-width:220px; }
.td-cant { white-space:nowrap; text-align:center; }
.td-precio { text-align:center; padding:6px; }
.precio-cell { display:flex; flex-direction:column; align-items:center; gap:2px; border-radius:6px; padding:6px 8px; }
.precio-minimo { background:rgba(21,128,61,0.12); border:1px solid rgba(21,128,61,0.3); }
.precio-unit { font-weight:700; font-size:0.95rem; }
.precio-minimo .precio-unit { color:var(--color-green); }
.precio-formula { font-size:0.76rem; color:#6b7280; margin-top:1px; }
.minimo-tag { font-size:0.72rem; color:var(--color-green); font-weight:700; }
.obs-tag { font-size:0.72rem; color:#6366f1; max-width:140px; text-overflow:ellipsis; overflow:hidden; white-space:nowrap; }
.precio-sin-prov { color:var(--color-text-muted); }
.fila-total { background:rgba(var(--accent-rgb),0.04); }
.fila-iva { background:rgba(234,179,8,0.04); }
.fila-footer-input { background:rgba(var(--accent-rgb),0.02); }
.input-footer { width:110px; padding:5px 8px; border:1.5px solid rgba(var(--accent-rgb),0.2); border-radius:6px; font-size:0.85rem; text-align:right; }
.input-footer:focus { outline:none; border-color:var(--color-accent); }
.input-footer-text { width:100%; max-width:180px; padding:5px 8px; border:1.5px solid rgba(var(--accent-rgb),0.2); border-radius:6px; font-size:0.82rem; }
.input-footer-text:focus { outline:none; border-color:var(--color-accent); }
.input-precio { width:100px; padding:5px 8px; border:1.5px solid var(--color-surface-2); border-radius:6px; font-size:0.85rem; text-align:right; }
.input-precio:focus { outline:none; border-color:var(--color-accent); }
.btn-adjudicar { padding:4px 12px; background:#15803d; color:#fff; border:none; border-radius:6px; font-size:0.78rem; font-weight:700; cursor:pointer; transition:filter 0.15s; }
.btn-adjudicar:hover { filter:brightness(1.12); }
.btn-adjudicar:disabled { opacity:0.6; cursor:not-allowed; }
.badge-iva { display:inline-block; padding:1px 7px; border-radius:10px; font-size:0.68rem; font-weight:700; }
.iva-si { background:rgba(234,179,8,0.2); color:#b45309; }
.iva-no { background:rgba(21,128,61,0.15); color:#15803d; }
/* Modal */
.modal-overlay { position:fixed; inset:0; background:rgba(0,0,0,0.5); display:flex; align-items:center; justify-content:center; z-index:1000; padding:16px; }
.modal-box { background:var(--color-surface); border-radius:12px; padding:24px; width:100%; max-width:820px; max-height:90vh; overflow-y:auto; box-shadow:0 20px 60px rgba(0,0,0,0.3); }
.modal-title { font-size:1.1rem; font-weight:800; color:var(--color-accent); margin-bottom:16px; }
.drop-zone { border:2px dashed rgba(var(--accent-rgb),0.3); border-radius:10px; padding:28px; text-align:center; cursor:pointer; transition:border-color 0.2s; }
.drop-zone:hover { border-color:var(--color-accent); }
.banner-iva { display:flex; align-items:center; gap:12px; padding:10px 14px; border-radius:8px; margin-bottom:12px; font-size:0.88rem; font-weight:600; flex-wrap:wrap; }
.banner-iva-si { background:rgba(234,179,8,0.12); color:#b45309; border:1px solid rgba(234,179,8,0.3); }
.banner-iva-no { background:rgba(21,128,61,0.1); color:#15803d; border:1px solid rgba(21,128,61,0.25); }
.select-iva { font-size:0.82rem; padding:3px 8px; border-radius:6px; border:1px solid rgba(var(--accent-rgb),0.2); margin-left:auto; }
.tabla-preview { width:100%; border-collapse:collapse; font-size:0.84rem; }
.tabla-preview th, .tabla-preview td { border:1px solid rgba(var(--accent-rgb),0.12); padding:6px 10px; vertical-align:middle; }
.tabla-preview th { background:var(--color-accent); color:#fff; }
.badge-confianza { display:inline-block; padding:2px 8px; border-radius:10px; font-size:0.75rem; font-weight:700; }
.conf-alta { background:rgba(21,128,61,0.15); color:#15803d; }
.conf-media { background:rgba(234,179,8,0.15); color:#b45309; }
.conf-baja { background:rgba(220,38,38,0.12); color:#dc2626; }
.input-precio-sm { width:90px; padding:4px 6px; border:1px solid rgba(var(--accent-rgb),0.2); border-radius:5px; font-size:0.84rem; text-align:right; }
.input-obs { width:120px; padding:4px 6px; border:1px solid rgba(var(--accent-rgb),0.2); border-radius:5px; font-size:0.82rem; }
.no-mapeado-row { display:flex; align-items:center; gap:10px; padding:6px 0; border-bottom:1px solid rgba(var(--accent-rgb),0.08); flex-wrap:wrap; }
.no-cotiza-cell { background: rgba(107,114,128,0.07) !important; border: 1px dashed rgba(107,114,128,0.35) !important; }
.no-cotiza-monto { color: #6b7280; }
.no-cotiza-tag { font-size:0.7rem; color:#6b7280; font-style:italic; font-weight:700; margin-top:2px; }
/* ── Solo visible al imprimir ── */
.only-print { display: none; }

@media print {
  /* La hoja apaisada la pone imprimirApaisado() solo para este papel: un @page
     acá valía para todas las pantallas (utils/impresion.js). */

  /* Ocultar UI de navegación y controles */
  .no-print { display: none !important; }
  .modal-overlay { display: none !important; }

  /* Mostrar header de impresión */
  .only-print { display: block !important; }

  /* Reset general para impresión */
  body { background: #fff !important; color: #000 !important; font-size: 10px; }
  .card { box-shadow: none !important; border: none !important; padding: 0 !important; margin: 0 !important; }
  .card-title { display: none !important; }

  /* Secciones */
  .nota-section { margin-bottom: 16px; page-break-inside: avoid; }
  .rubro-section { border: 1px solid #ccc !important; border-radius: 0 !important; margin-bottom: 12px; page-break-inside: avoid; }
  .nota-header { background: #f0f0f0 !important; padding: 6px 10px !important; }
  .rubro-header { background: #e8e8e8 !important; padding: 6px 10px !important; }

  /* Tabla */
  .tabla-comparativo { font-size: 9.5px; width: 100%; }
  .tabla-comparativo th, .tabla-comparativo td { border: 1px solid #aaa !important; padding: 4px 6px !important; }
  .th-item { background: var(--color-accent) !important; color: #fff !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .th-proveedor { background: rgba(var(--accent-rgb), 0.9) !important; color: #fff !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .precio-minimo { background: rgba(21,128,61,0.15) !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .fila-total { background: #f5f5f5 !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }

  /* Celdas sin cotización */
  .no-cotiza-cell { background: #efefef !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .no-cotiza-monto { color: #888 !important; }

  /* Inputs del footer → mostrar como texto limpio */
  .input-footer, .input-footer-text {
    border: none !important;
    background: transparent !important;
    padding: 0 !important;
    width: auto !important;
    font-size: 9px;
    text-align: center;
  }
  .input-precio { display: none; }

  /* El encabezado con el logo es EncabezadoImpreso. */
  .nota-titulo { color: var(--color-accent) !important; }

  /* Impresión de rubro único: ocultar todo excepto el rubro activo */
  .print-single-rubro .nota-section:not(.nota-con-activo) { display: none !important; }
  .print-single-rubro .nota-section.nota-con-activo .nota-header { display: none !important; }
  .print-single-rubro .rubro-section:not(.rubro-print-activo) { display: none !important; }
}
</style>
