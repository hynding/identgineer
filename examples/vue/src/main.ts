import { createApp, version } from "vue";
import App from "./App.vue";
import { allowEmptyMarkupForVue34 } from "./trusted-types";
import "./styles.css";

allowEmptyMarkupForVue34(version);
createApp(App).mount("#app");
