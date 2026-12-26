import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true,
    port: 5173,
    // Allow the sandbox preview host (dynamic e2b.app subdomains).
    allowedHosts: true,
  },
  // Node-unrar-js ships a wasm we load via ?url; keep it out of pre-bundling.
  optimizeDeps: { exclude: ["node-unrar-js"] },
});
