import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Configuración de Vite pensada para Tauri: puerto fijo y sin limpiar la consola,
// para que los errores de Rust sigan visibles.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  define: {
    // Versión de la app (la de package.json), para el aviso de versión nueva.
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? ""),
  },
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      // No observar el código Rust desde Vite (lo recompila Tauri).
      ignored: ["**/src-tauri/**"],
    },
  },
});
