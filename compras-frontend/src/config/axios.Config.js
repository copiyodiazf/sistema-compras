import axios from "axios";

// La API del Sistema de Compras (compras-backend). Es otro servidor que el de
// Costos, con otra base y otros usuarios.
const RAW = import.meta.env.VITE_API_BASE_URL || import.meta.env.VITE_API_URL || "";
const API_BASE_URL = RAW
  ? RAW.endsWith("/api") ? RAW : RAW.replace(/\/+$/, "") + "/api"
  : "/api";

const api = axios.create({ baseURL: API_BASE_URL, timeout: 60000 });

api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem("token");
    if (token) config.headers.Authorization = `Bearer ${token}`;
    return config;
  },
  (error) => Promise.reject(error)
);

api.interceptors.response.use(
  (res) => res,
  (error) => {
    console.error("[AXIOS] ERROR", error?.response?.status, error?.config?.url, error?.response?.data || error?.message);
    // Sesión vencida o usuario dado de baja: afuera. En el ingreso no: un 401 ahí
    // es la contraseña mal puesta, y recargar la página borraría el mensaje.
    if (error.response?.status === 401 && !String(error?.config?.url || "").includes("/auth/login")) {
      localStorage.removeItem("token");
      window.location.href = "/";
    }
    // Sin respuesta al guardar (se cortó, o pasó el minuto): el servidor pudo
    // haberlo guardado igual. Reintentar dejaría la nota o la cotización repetida.
    const metodo = (error?.config?.method || "get").toLowerCase();
    if (!error.response && metodo !== "get" && !axios.isCancel(error)) {
      error.response = {
        status: 0,
        data: { message: "No hubo respuesta del servidor y puede que se haya guardado igual. Mirá el listado antes de volver a guardar." },
      };
    }
    return Promise.reject(error);
  }
);

export default api;
