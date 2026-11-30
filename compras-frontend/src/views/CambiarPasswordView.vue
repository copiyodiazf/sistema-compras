<template>
  <div>
    <div class="card" style="margin-bottom:14px;">
      <div class="card-title" style="margin:0;">🔑 Cambiar mi contraseña</div>
      <p class="ayuda">
        Cada uno cambia la suya. Nadie más —ni el administrador— puede ponerte una contraseña
        desde acá: si alguien más pudiera elegirla, la conocería, y entonces dejaría de
        identificarte a vos.
      </p>
    </div>

    <div v-if="debeCambiar" class="card aviso-inicial" style="margin-bottom:14px;">
      <strong>Todavía estás usando la contraseña con la que te crearon la cuenta.</strong>
      <p>
        Esa contraseña te la pasaron por mensaje y quedó escrita en el teléfono de dos personas.
        Cambiala por una que sepas solo vos.
      </p>
    </div>

    <div class="card" style="max-width:460px;">
      <form @submit.prevent="cambiar">
        <div class="form-group">
          <label>Contraseña actual</label>
          <input type="password" v-model="actual" autocomplete="current-password" />
          <small>Se pide aunque ya hayas entrado: evita que alguien que encuentre tu sesión
            abierta se quede con la cuenta.</small>
        </div>

        <div class="form-group">
          <label>Contraseña nueva</label>
          <input type="password" v-model="nueva" autocomplete="new-password" />
          <!-- La fuerza se muestra mientras se escribe, no al guardar: avisar
               tarde es hacer escribir dos veces. -->
          <div v-if="nueva" class="fuerza">
            <div class="barra"><div :class="['barra-llena', fuerza.clase]"
                 :style="{ width: fuerza.porcentaje + '%' }"></div></div>
            <span :class="fuerza.clase">{{ fuerza.texto }}</span>
          </div>
          <small v-else>Mínimo 8 caracteres.</small>
        </div>

        <div class="form-group">
          <label>Repetir la nueva</label>
          <input type="password" v-model="repetir" autocomplete="new-password" />
          <small v-if="repetir && repetir !== nueva" class="error">No coinciden.</small>
        </div>

        <button class="btn-action" style="width:100%; margin-top:6px;"
                type="submit" :disabled="cargando || !puedeGuardar">
          <i class="fas fa-key"></i> {{ cargando ? "Cambiando…" : "Cambiar la contraseña" }}
        </button>
      </form>
    </div>

    <div class="card consejos" style="max-width:460px; margin-top:14px;">
      <div class="card-title" style="margin-top:0; font-size:.95rem;">Qué hace fuerte a una contraseña</div>
      <ul>
        <li><strong>El largo, más que los símbolos.</strong> Tres o cuatro palabras sueltas que
          recuerdes son más difíciles de adivinar que ocho caracteres raros.</li>
        <li><strong>Que no tenga tu nombre ni el año.</strong> Es lo primero que prueba
          cualquier ataque automático.</li>
        <li><strong>Que no la uses en otro lado.</strong> Si se filtra de otro sitio, quien la
          tenga prueba acá.</li>
      </ul>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useAuthStore } from "../stores/authStore.js";
import { useToast } from "vue-toastification";

export default {
  name: "CambiarPasswordView",
  setup() { return { authStore: useAuthStore(), toast: useToast() }; },
  data() {
    return { actual: "", nueva: "", repetir: "", cargando: false };
  },
  computed: {
    debeCambiar() {
      return localStorage.getItem("debe_cambiar_password") === "true";
    },
    puedeGuardar() {
      return this.actual && this.nueva.length >= 8 && this.nueva === this.repetir
        && this.nueva !== this.actual;
    },
    // Una estimación honesta y simple: pesa el largo por encima de todo,
    // porque es lo que más cuesta romper.
    fuerza() {
      const p = this.nueva;
      let puntos = Math.min(p.length * 6, 60);
      if (/[a-z]/.test(p) && /[A-Z]/.test(p)) puntos += 12;
      if (/\d/.test(p)) puntos += 10;
      if (/[^a-zA-Z0-9]/.test(p)) puntos += 18;
      // Nombre propio + año es el patrón que se prueba primero.
      if (/^[A-Za-z]+\d{2,4}$/.test(p)) puntos = Math.min(puntos, 30);
      if (p.length < 8) puntos = Math.min(puntos, 25);

      const porcentaje = Math.min(puntos, 100);
      if (porcentaje < 40) return { porcentaje, clase: "debil", texto: "Débil" };
      if (porcentaje < 70) return { porcentaje, clase: "media", texto: "Aceptable" };
      return { porcentaje, clase: "fuerte", texto: "Fuerte" };
    },
  },
  methods: {
    async cambiar() {
      this.cargando = true;
      try {
        await api.put("/usuarios/mi-password", { actual: this.actual, nueva: this.nueva });
        localStorage.removeItem("debe_cambiar_password");
        this.toast.success("Contraseña cambiada. La próxima vez entrá con la nueva.", { timeout: 8000 });
        this.actual = this.nueva = this.repetir = "";
        this.$router.push({ name: "DashboardHome" });
      } catch (e) {
        this.toast.error(e.response?.data?.message || "No se pudo cambiar la contraseña");
      } finally { this.cargando = false; }
    },
  },
};
</script>

<style scoped>
.ayuda { margin: 10px 0 0; font-size: .88rem; color: var(--color-text-muted); line-height: 1.55; }
.form-group { margin-bottom: 16px; }
.form-group label { display: block; margin-bottom: 5px; font-size: .9rem; font-weight: 600; }
.form-group input { width: 100%; }
.form-group small { display: block; margin-top: 5px; font-size: .8rem; color: var(--color-text-muted); line-height: 1.45; }
.form-group small.error { color: #dc2626; }

.aviso-inicial { border-left: 4px solid #b45309; }
.aviso-inicial p { margin: 6px 0 0; font-size: .88rem; color: var(--color-text-muted); line-height: 1.55; }

.fuerza { display: flex; align-items: center; gap: 10px; margin-top: 8px; }
.barra { flex: 1; height: 6px; background: #e5e7eb; border-radius: 3px; overflow: hidden; }
.barra-llena { height: 100%; border-radius: 3px; transition: width .2s, background .2s; }
.barra-llena.debil { background: #dc2626; }
.barra-llena.media { background: #b45309; }
.barra-llena.fuerte { background: #15803d; }
.fuerza span { font-size: .8rem; font-weight: 600; }
.fuerza span.debil { color: #dc2626; }
.fuerza span.media { color: #b45309; }
.fuerza span.fuerte { color: #15803d; }

.consejos ul { margin: 8px 0 0; padding-left: 18px; font-size: .86rem; line-height: 1.6; color: var(--color-text-muted); }
.consejos li { margin-bottom: 7px; }
</style>
