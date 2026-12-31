import path from "path"
import react from "@vitejs/plugin-react"
// 从 vitest/config 导入：在 vite 的 defineConfig 基础上额外支持 test 字段
import { defineConfig } from "vitest/config"
import pkg from "./package.json"

// https://vite.dev/config/
// BISMUTH_OFFLINE=1：构建可双击打开的离线单文件版（所有资源内联、无跨文件请求，
// 绕开 file:// 下 ES module / CSS 被浏览器按跨源拦截的限制）。日常构建不启用。
const offline = process.env.BISMUTH_OFFLINE === '1'

export default defineConfig({
  base: './',
  plugins: [
    react(),
  ],
  esbuild: {
    // 生产压缩时移除调试日志（dev 不压缩，仍可在控制台看到）；保留 console.error/warn 用于线上问题诊断
    pure: ['console.log', 'console.debug'],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  define: {
    // 可用环境变量 BISMUTH_VERSION 临时覆盖，默认取 package.json
    __APP_VERSION__: JSON.stringify(process.env.BISMUTH_VERSION || pkg.version),
  },
  build: {
    // 离线版独自输出到 dist-offline，不覆盖线上部署产物
    outDir: offline ? 'dist-offline' : 'dist',
    // 离线单文件版会把 hls.js 一并并入主包（约 1.2MB），单独放阈值避免误报；
    // 线上构建仍按 600 报警，hls chunk 独立按需加载约 522KB 属合理的按需内核
    chunkSizeWarningLimit: offline ? 1600 : 600,
    rollupOptions: {
      output: offline
        ? {
            // 单文件版必须合并全部动态 import（hls.js 会被静态并入主包），
            // 否则 file:// 下按相对路径再次取文件同样会被拦截。仅构建层生效，不改源码。
            inlineDynamicImports: true,
          }
        : {
            // 按依赖拆分 chunk:hls.js 体积最大且可独立缓存,react 运行时单独成块
            manualChunks(id) {
              if (!id.includes("node_modules")) return undefined;
              if (id.includes("node_modules/hls.js")) return "hls";
              if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return "react";
              return "vendor";
            },
          },
    },
  },
  test: {
    // 纯函数测试用 node 环境即可（无 DOM 依赖），零额外配置、启动快
    environment: 'node',
    include: ['src/**/*.{test,spec}.ts'],
  },
});
