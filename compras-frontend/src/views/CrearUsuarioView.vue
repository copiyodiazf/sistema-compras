<template>
  <div class="usuarios">
    <!-- ── Quiénes entran ─────────────────────────────────────────────── -->
    <div class="card">
      <div class="card-title">👥 Usuarios</div>

      <p v-if="cargando" class="vacio">Cargando…</p>
      <p v-else-if="!usuarios.length" class="vacio">Todavía no hay usuarios.</p>

      <div v-else class="tabla-scroll">
        <table class="tabla">
          <thead>
            <tr>
              <th>Nombre</th>
              <th>Email</th>
              <th>Rol</th>
              <th>Contraseña</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="u in usuarios" :key="u.id" :class="{ 'de-baja': u.activo === false }">
              <td class="nombre">
                <input v-if="editando === u.id" v-model="edicion.nombre" class="editar"
                       @keyup.enter="guardarEdicion(u)" @keyup.esc="editando = null" />
                <template v-else>
                  {{ u.nombre }}
                  <span v-if="u.id === miId" class="vos">vos</span>
                  <span v-if="u.activo === false" class="baja">de baja</span>
                </template>
              </td>
              <td class="email">
                <input v-if="editando === u.id" v-model="edicion.email" type="email" class="editar"
                       @keyup.enter="guardarEdicion(u)" @keyup.esc="editando = null" />
                <template v-else>{{ u.email }}</template>
              </td>
              <td>
                <select
                  :value="u.rol"
                  :disabled="u.id === miId || guardando === u.id"
                  :title="u.id === miId ? 'Nadie cambia su propio rol' : ''"
                  @change="cambiarRol(u, $event.target.value)"
                >
                  <option v-for="r in ROLES" :key="r.valor" :value="r.valor">
                    {{ r.texto }}
                  </option>
                </select>
              </td>
              <td>
                <span v-if="u.debe_cambiar_password" class="pendiente">
                  todavía la inicial
                </span>
                <span v-else class="propia">propia</span>
              </td>
              <td class="acciones">
                <template v-if="editando === u.id">
                  <button class="btn-chico guardar" :disabled="guardando === u.id" @click="guardarEdicion(u)">Guardar</button>
                  <button class="btn-chico" @click="editando = null">Cancelar</button>
                </template>
                <template v-else>
                <button class="btn-chico" :disabled="guardando === u.id" @click="empezarEdicion(u)">Editar</button>
                <button v-if="u.activo === false" class="btn-chico reactivar"
                        :disabled="guardando === u.id" @click="reactivar(u)">Reactivar</button>
                <button v-else-if="u.id !== miId" class="btn-chico dar-baja"
                        :disabled="guardando === u.id" @click="darDeBaja(u)">Dar de baja</button>
                </template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <p class="nota">
        El rol lo cambia un administrador; la contraseña, nunca. Es de la
        persona: si otro la puede elegir, la conoce, y deja de identificar a
        nadie. Un cambio de rol le toma a quien tenga la sesión abierta recién
        cuando vuelve a entrar.
      </p>
    </div>

    <!-- ── Alta ───────────────────────────────────────────────────────── -->
    <div class="card">
      <div class="card-title">👤 Crear usuario</div>
      <!-- autocomplete apagado a propósito: con un correo seguido de una
           contraseña, el navegador cree que es la pantalla de ingreso y
           rellena el correo y la contraseña de QUIEN ESTÁ ADENTRO. El correo
           se ve (y no se deja cambiar), pero la contraseña queda oculta en
           los puntitos: la cuenta nueva terminaba con la clave del admin. -->
      <form ref="formAlta" @submit.prevent="guardar" autocomplete="off">
        <div class="form-group">
          <label>Nombre *</label>
          <input ref="nombre" type="text" v-model="form.nombre" required placeholder="Nombre y apellido" autocomplete="off" />
        </div>
        <div class="form-group">
          <label>Email *</label>
          <input type="email" v-model="form.email" required :placeholder="ejemploEmail"
                 name="email-cuenta-nueva" autocomplete="off" />
        </div>
        <div class="form-group">
          <label>Contraseña inicial *</label>
          <input
            type="password" v-model="form.password" required minlength="8"
            name="clave-cuenta-nueva" autocomplete="new-password"
            placeholder="Mínimo 8 caracteres"
          />
          <small class="ayuda">
            Es provisoria: quien reciba la cuenta va a ver el aviso para
            cambiarla. Evitá el nombre con un año — es el primer patrón que
            prueba cualquier ataque automático.
          </small>
        </div>
        <div class="form-group">
          <label>Rol</label>
          <select v-model="form.rol">
            <option v-for="r in ROLES" :key="r.valor" :value="r.valor">
              {{ r.texto }}
            </option>
          </select>
        </div>
        <div class="botones">
          <button type="submit" class="btn-action btn-user" :disabled="loading">
            <span v-if="loading"><i class="fas fa-spinner fa-spin"></i> Creando…</span>
            <span v-else><i class="fas fa-user-plus"></i> Crear usuario</span>
          </button>
          <button
            type="button" class="btn-action btn-cancelar"
            @click="$router.push({ name: 'DashboardHome' })"
          >
            Cancelar
          </button>
        </div>
      </form>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useToast } from "vue-toastification";
import { empresa } from "../config/empresa.js";
import { useAuthStore } from "../stores/authStore.js";

// La misma lista que ROLES del servidor, con el texto que entiende quien la
// lee. Si el servidor suma un rol y acá no está, la pantalla lo muestra igual
// como código: es feo, pero es preferible a esconderlo.
// Los del Sistema de Compras: las contadoras y los socios no tienen cuenta acá
// (trabajan en el Sistema de Costos, y nadie cruza).
const ROLES = [
  { valor: "jefe_obra", texto: "Jefe de obra — crea notas de pedido" },
  { valor: "control_gestion", texto: "Control de gestión — aprueba notas" },
  { valor: "compras", texto: "Compras — cotizaciones y proveedores" },
  { valor: "admin", texto: "Administrador — da de alta usuarios y puede todo" },
];

export default {
  name: "CrearUsuarioView",
  setup() { return { toast: useToast(), auth: useAuthStore() }; },
  data() {
    return {
      ROLES,
      editando: null,
      edicion: { nombre: "", email: "" },
      loading: false,
      cargando: true,
      guardando: null,
      usuarios: [],
      form: { nombre: "", email: "", password: "", rol: "jefe_obra" },
    };
  },
  computed: {
    miId() { return Number(this.auth.user?.id); },
    ejemploEmail() {
      return `usuario@${String(empresa.corto || "empresa").toLowerCase()}.com`;
    },
  },
  // Con ?alta en la dirección: directo al formulario, con el cursor en el
  // nombre. Se mira también el cambio de dirección, porque si ya se estaba en
  // la pantalla no se vuelve a montar.
  watch: {
    "$route.query.alta"() { this.irAlAlta(); },
  },
  mounted() {
    this.traer();
    this.irAlAlta();
  },
  methods: {
    irAlAlta() {
      if (!this.$route.query.alta) return;
      this.$nextTick(() => {
        this.$refs.formAlta?.scrollIntoView({ behavior: "smooth", block: "start" });
        this.$refs.nombre?.focus();
      });
    },
    async traer() {
      this.cargando = true;
      try {
        const { data } = await api.get("/usuarios");
        this.usuarios = Array.isArray(data) ? data : [];
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudieron traer los usuarios");
      } finally { this.cargando = false; }
    },

    // Dar de baja, no borrar: borrar se llevaba sus notas de pedido y dejaba
    // cada gasto que cargó sin autor. Dado de baja no entra más, pero la
    // historia queda.
    // Corregir el nombre o el email. La contraseña no: cada uno cambia la suya.
    empezarEdicion(u) {
      this.editando = u.id;
      this.edicion = { nombre: u.nombre, email: u.email };
    },
    async guardarEdicion(u) {
      const cambios = {};
      if (this.edicion.nombre.trim() !== u.nombre) cambios.nombre = this.edicion.nombre;
      if (this.edicion.email.trim().toLowerCase() !== String(u.email).toLowerCase()) cambios.email = this.edicion.email;
      if (!Object.keys(cambios).length) { this.editando = null; return; }
      if (cambios.email && !confirm(`El email es con lo que ${u.nombre} entra al sistema.

`
        + `Desde ahora va a tener que entrar con ${cambios.email.trim()}. ¿Seguimos?`)) return;
      this.guardando = u.id;
      try {
        const { data } = await api.put(`/usuarios/${u.id}`, cambios);
        this.toast.success(data?.message || "Listo.");
        this.editando = null;
        await this.traer();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudieron guardar los cambios");
      } finally { this.guardando = null; }
    },

    async darDeBaja(u) {
      if (!confirm(`¿Dar de baja a ${u.nombre}?

No va a poder entrar más (si tiene el sistema abierto, queda afuera). `
        + "Lo que cargó sigue diciendo que lo cargó él. Se puede reactivar cuando quieras.")) return;
      this.guardando = u.id;
      try {
        const { data } = await api.delete(`/usuarios/${u.id}`);
        this.toast.success(data?.message || "Usuario dado de baja");
        await this.traer();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo dar de baja");
      } finally { this.guardando = null; }
    },
    async reactivar(u) {
      this.guardando = u.id;
      try {
        const { data } = await api.post(`/usuarios/${u.id}/reactivar`);
        this.toast.success(data?.message || "Usuario reactivado");
        await this.traer();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo reactivar");
      } finally { this.guardando = null; }
    },

    async cambiarRol(usuario, rol) {
      if (rol === usuario.rol) return;
      this.guardando = usuario.id;
      try {
        const { data } = await api.put(`/usuarios/${usuario.id}/rol`, { rol });
        this.toast.success(data?.message || "Rol cambiado");
        await this.traer();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "No se pudo cambiar el rol");
        // Se vuelve a traer para que el desplegable no quede mostrando un rol
        // que el servidor rechazó.
        await this.traer();
      } finally { this.guardando = null; }
    },

    async guardar() {
      this.loading = true;
      try {
        await api.post("/usuarios", this.form);
        this.toast.success(`${this.form.nombre} ya puede entrar.`);
        this.form = { nombre: "", email: "", password: "", rol: "jefe_obra" };
        await this.traer();
      } catch (err) {
        this.toast.error(err.response?.data?.message || "Error al crear usuario");
      } finally { this.loading = false; }
    },
  },
};
</script>

<style scoped>
/* Dado de baja: se sigue viendo (es historia), pero apagado. */
tr.de-baja td { opacity: .55; }
tr.de-baja td:last-child { opacity: 1; }
.baja { margin-left: 6px; font-size: .7rem; padding: 1px 6px; border-radius: 8px;
  background: #fde2e2; color: #9b1c1c; font-weight: 600; }
.acciones { white-space: nowrap; display: flex; gap: 6px; flex-wrap: wrap; }
.editar { width: 100%; min-width: 140px; padding: 5px 8px; border: 1px solid #cbd5e1; border-radius: 6px; }
.guardar { border-color: #93b4e0; color: #1e4f91; }
.btn-chico { font-size: .78rem; padding: 4px 10px; border-radius: 6px; border: 1px solid; cursor: pointer; background: #fff; }
.btn-chico:disabled { opacity: .5; cursor: default; }
.dar-baja { border-color: #e8a5a5; color: #9b1c1c; }
.reactivar { border-color: #9fd3a9; color: #166534; }
.usuarios {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 780px;
  margin: 0 auto;
}

.tabla-scroll { overflow-x: auto; }

.tabla { width: 100%; border-collapse: collapse; }
.tabla th {
  text-align: left;
  font-size: 0.75rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-text-muted);
  font-weight: 600;
  padding: 6px 10px 8px 0;
  border-bottom: 1px solid var(--color-surface-2);
}
.tabla td {
  padding: 10px 10px 10px 0;
  border-bottom: 1px solid var(--color-surface-2);
  vertical-align: middle;
}
.tabla tr:last-child td { border-bottom: none; }

.nombre { font-weight: 600; white-space: nowrap; }
.email { color: var(--color-text-muted); }

.vos {
  margin-left: 6px;
  font-size: 0.68rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--color-accent);
  background: var(--color-accent-dim);
  border-radius: 999px;
  padding: 2px 7px;
}

.tabla select { width: 100%; min-width: 210px; }
.tabla select:disabled { opacity: 0.55; cursor: not-allowed; }

.pendiente { color: var(--color-yellow); font-weight: 600; font-size: 0.85rem; }
.propia { color: var(--color-green); font-size: 0.85rem; }

.vacio { color: var(--color-text-muted); margin: 4px 0 0; }

.nota {
  margin: 14px 0 0;
  font-size: 0.85rem;
  line-height: 1.55;
  color: var(--color-text-muted);
  border-left: 3px solid var(--color-accent-dim);
  padding-left: 12px;
}

.ayuda {
  display: block;
  margin-top: 6px;
  font-size: 0.8rem;
  line-height: 1.5;
  color: var(--color-text-muted);
}

.botones { display: flex; gap: 12px; margin-top: 8px; }
.botones .btn-user { flex: 1; }
.btn-cancelar { background: var(--color-text-muted); padding: 10px 20px; }
</style>
