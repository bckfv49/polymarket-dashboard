import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  resolve: {
    alias:
      mode === "static"
        ? {
            "./transport": fileURLToPath(
              new URL("./src/direct.ts", import.meta.url),
            ),
          }
        : undefined,
  },
  server: { proxy: { "/api": "http://127.0.0.1:8765" } },
}));
