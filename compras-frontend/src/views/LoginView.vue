<template>
  <div class="login-bg">
    <div class="login-card">
      <img :src="empresa.logo" :alt="empresa.nombre" class="login-logo" />
      <h1 class="login-title">SISTEMA DE COMPRAS</h1>
      <p class="login-subtitle">{{ empresa.nombre }}</p>

      <form @submit.prevent="handleLogin" class="login-form">
        <div class="form-group">
          <label>Email</label>
          <input v-model="email" type="email" placeholder="usuario@empresa.com" required autocomplete="email" />
        </div>
        <div class="form-group">
          <label>Contraseña</label>
          <input v-model="password" type="password" placeholder="••••••••" required autocomplete="current-password" />
        </div>
        <button type="submit" class="btn-login" :disabled="loading">
          <span v-if="loading"><i class="fas fa-spinner fa-spin"></i> Ingresando...</span>
          <span v-else><i class="fas fa-sign-in-alt"></i> Ingresar</span>
        </button>
        <p v-if="error" class="login-error">{{ error }}</p>
      </form>
    </div>
  </div>
</template>

<script>
import api from "../config/axios.Config.js";
import { useAuthStore } from "../stores/authStore.js";
import { empresa } from "../config/empresa.js";

export default {
  name: "LoginView",
  setup() { return { empresa }; },
  data() {
    return { email: "", password: "", loading: false, error: "" };
  },
  methods: {
    async handleLogin() {
      this.loading = true;
      this.error = "";
      try {
        const res = await api.post("/auth/login", { email: this.email, password: this.password });
        const token = res.data.token;
        localStorage.setItem("token", token);
        // Si todavia usa la contrasena con la que la creo el administrador, la
        // pantalla se lo va a recordar hasta que la cambie.
        if (res.data?.usuario?.debe_cambiar_password) {
          localStorage.setItem("debe_cambiar_password", "true");
        } else {
          localStorage.removeItem("debe_cambiar_password");
        }
        const authStore = useAuthStore();
        authStore.loadUserFromToken(token);
        this.$router.push({ name: "DashboardHome" });
      } catch (err) {
        const isTimeout = err.code === "ECONNABORTED" || err?.message?.includes("timeout");
        if (isTimeout) {
          this.error = "El servidor tardó en responder. Intentá de nuevo en unos segundos.";
        } else {
          this.error = err.response?.data?.message || "Error al ingresar";
        }
      } finally {
        this.loading = false;
      }
    },
  },
};
</script>

<style scoped>
.login-bg {
  min-height: 100vh;
  background: var(--color-bg);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
.login-card {
  background: var(--color-surface);
  border-radius: 16px;
  box-shadow: 0 8px 32px rgba(var(--accent-rgb), 0.14);
  padding: 40px 36px;
  width: 100%;
  max-width: 400px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}
.login-logo { width: 320px; max-height: 140px; object-fit: contain; margin-bottom: 8px; }
.login-title { font-size: 1.4rem; font-weight: 900; color: var(--color-accent); text-align: center; margin: 0; letter-spacing: 1px; }
.login-subtitle { color: var(--color-text-muted); font-size: 0.9rem; margin: 0 0 12px; }
.login-form { width: 100%; display: flex; flex-direction: column; gap: 14px; }
.form-group { display: flex; flex-direction: column; gap: 6px; }
.form-group label { font-weight: 700; font-size: 0.9rem; color: var(--color-text); }
.form-group input {
  padding: 11px 14px;
  border: 1.5px solid var(--color-surface-2);
  border-radius: 10px;
  font-size: 0.95rem;
  background: #fff;
  color: var(--color-text);
  transition: border-color 0.15s;
}
.form-group input:focus { outline: none; border-color: var(--color-accent); box-shadow: 0 0 0 3px rgba(var(--accent-rgb),0.12); }
.btn-login {
  width: 100%;
  padding: 12px;
  background: var(--color-accent);
  color: #fff;
  border: none;
  border-radius: 10px;
  font-size: 1rem;
  font-weight: 800;
  cursor: pointer;
  transition: filter 0.15s, transform 0.15s;
  margin-top: 6px;
}
.btn-login:hover:not(:disabled) { filter: brightness(1.12); }
.btn-login:active { transform: scale(0.97); }
.btn-login:disabled { opacity: 0.7; cursor: not-allowed; }
.login-error { color: #dc2626; font-size: 0.88rem; text-align: center; margin: 0; }
</style>