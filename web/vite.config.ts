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
    "/api": (env.VITE_API_MODE === 'school' || env.VITE_API_MODE === 'mati') ? (env.VITE_API_PROXY || 'http://127.0.0.1:8000') : 'http://127.0.0.1:8765',
    "/admin": 'http://127.0.0.1:8000',
    "/static": 'http://127.0.0.1:8000',
  } },
  // 预览生产构建时同样代理后端，便于用同一套浏览器验收跑真实产物。
  preview: { proxy: {
    "/api": env.VITE_API_PROXY || 'http://127.0.0.1:8000',
    "/admin": 'http://127.0.0.1:8000',
    "/static": 'http://127.0.0.1:8000',
  } },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          // React 必须先单独成块：否则 Rollup 会把它并进 editor 块，
          // 登录页即便不需要编辑器，也会因为要用 React 而把 480KB 的编辑器一起下载。
          if (id.includes("node_modules/react") || id.includes("node_modules/scheduler"))
            return "react";
          if (id.includes("codemirror") || id.includes("@lezer"))
            return "editor";
          // 不再手工拆 markdown：交给 Rollup 放进真正按需加载的 chunk，
          // 之前手工指定会让入口静态依赖到它，登录页反而多下 130KB。
        },
      },
    },
  },
}; });
