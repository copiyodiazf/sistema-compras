import { createApp } from "vue";
import { createPinia } from "pinia";
import Toast from "vue-toastification";
import "vue-toastification/dist/index.css";
import App from "./App.vue";
import router from "./router/index.js";
import { aplicarMarca } from "./config/empresa.js";

// La marca se pinta ANTES de montar: si se hiciera despues, la pantalla
// abriria medio segundo con los colores de la otra empresa.
aplicarMarca();

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.use(Toast, { timeout: 3000, position: "top-right" });
app.mount("#app");