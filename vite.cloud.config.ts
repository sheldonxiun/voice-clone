import { createHash } from "node:crypto";
import path from "node:path";
import { defineConfig } from "vite";
import vinext from "vinext";
import { patchCssModules } from "vite-css-modules";

// Only the cloud shell is exported. Local Next pages and API modules never enter this graph.
export default defineConfig({
  root: path.resolve(import.meta.dirname, "src/cloudflare/web"),
  plugins: [
    patchCssModules({ exportMode: "default" }),
    vinext({
      rscOutDir: path.resolve(import.meta.dirname, "dist/server"),
      ssrOutDir: path.resolve(import.meta.dirname, "dist/server/ssr"),
      clientOutDir: path.resolve(import.meta.dirname, "dist/client"),
      nextConfig: { output: "export", poweredByHeader: false },
    }),
  ],
  build: { outDir: path.resolve(import.meta.dirname, "dist") },
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  css: {
    modules: {
      generateScopedName(name: string, filename: string) {
        const relative = path.relative(import.meta.dirname, filename.replace(/\?.*$/, "")).replaceAll("\\", "/");
        return `_${name}_${createHash("sha256").update(relative).digest("hex").slice(0, 7)}`;
      },
    },
  },
});
