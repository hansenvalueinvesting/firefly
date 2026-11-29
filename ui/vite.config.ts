import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// `npm run dev:ui` serves the UI with hot reload and forwards data requests
// to a Firefly server running on the default port.
export default defineConfig({
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 1200 },
  server: {
    proxy: {
      "/api": "http://localhost:7077",
      "/ws": { target: "ws://localhost:7077", ws: true },
    },
  },
});
