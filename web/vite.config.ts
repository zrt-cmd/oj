import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '..', 'VITE_');
  return {
  envDir: '..',
  cacheDir: 'node_modules/.vite-dev',
  plugins: [react()],
  base: "/",
  server: { proxy: {
    "/api": env.VITE_API_MODE === 'school' ? (env.VITE_API_PROXY || 'http://127.0.0.1:8000') : 'http://127.0.0.1:8765',
    "/admin": 'http://127.0.0.1:8000',
    "/static": 'http://127.0.0.1:8000',
  } },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("codemirror") || id.includes("@lezer"))
            return "editor";
          if (
            id.includes("katex") ||
            id.includes("remark") ||
            id.includes("rehype") ||
            id.includes("micromark") ||
            id.includes("mdast") ||
            id.includes("hast")
          )
            return "markdown";
        },
      },
    },
  },
}; });
