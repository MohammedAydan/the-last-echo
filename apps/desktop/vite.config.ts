import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

export default defineConfig({
  base: "./",
  resolve: {
    alias: [
      { find: /^@echo\/shared-contracts$/, replacement: fileURLToPath(new URL("../../packages/shared-contracts/src/index.ts", import.meta.url)) },
      { find: /^@echo\/level-loader$/, replacement: fileURLToPath(new URL("../../packages/level-loader/src/index.ts", import.meta.url)) },
      { find: /^@echo\/narrative$/, replacement: fileURLToPath(new URL("../../packages/narrative/src/index.ts", import.meta.url)) },
      { find: /^@echo\/gameplay$/, replacement: fileURLToPath(new URL("../../packages/gameplay/src/index.ts", import.meta.url)) },
      { find: /^@echo\/ui$/, replacement: fileURLToPath(new URL("../../packages/ui/src/index.ts", import.meta.url)) },
    ],
  },
  clearScreen: false,
  server: { port: 5174, strictPort: true, host: "127.0.0.1" },
  build: { target: "es2022", sourcemap: true, outDir: "dist", emptyOutDir: true },
});
