import "./styles.css";
import { App } from "./app.js";

const boot = () => {
  try {
    window.__cyberpank = new App();
  } catch (error) {
    console.error("[Cyberpank Escaper] boot failed", error);
    const loading = document.getElementById("loading");
    if (loading) {
      loading.innerHTML =
        '<div style="font-family:Orbitron,sans-serif;color:#ff2e88;letter-spacing:.2em;text-align:center;padding:20px">WEBGL НЕДОСТУПЕН<br><span style="font-size:11px;color:#8ba0c2;letter-spacing:.1em">Обновите браузер или включите аппаратное ускорение</span></div>';
    }
  }
};

if (document.readyState === "complete" || document.readyState === "interactive") {
  boot();
} else {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
}
