import base44 from "@base44/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const appDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(appDir, "../..");

// Vite loads the Base44 app's dependencies from this isolated package while
// the actual Base44 source/config stay in the monorepo root.
process.chdir(repoRoot);

const appDependencies = {
  name: "terrackia-app-package-resolution",
  enforce: "pre",
  resolveId(source) {
    if (
      !source ||
      source.startsWith(".") ||
      source.startsWith("/") ||
      source.startsWith("@/") ||
      source.startsWith("node:") ||
      source.startsWith("\0") ||
      source.startsWith("http:")
    ) return null;
    try {
      const resolved = import.meta.resolve(source);
      return resolved.startsWith("file:") ? fileURLToPath(resolved) : resolved;
    } catch {
      return null;
    }
  },
};

export default defineConfig({
  root: repoRoot,
  plugins: [
    appDependencies,
    base44({
      legacySDKImports: process.env.BASE44_LEGACY_SDK_IMPORTS === "true",
      hmrNotifier: true,
      navigationNotifier: true,
      analyticsTracker: false,
      visualEditAgent: false,
    }),
    react(),
  ],
  resolve: {
    alias: { "@": resolve(repoRoot, "src") },
    dedupe: ["react", "react-dom"],
  },
  server: { host: "127.0.0.1", port: 5174, strictPort: true },
  build: {
    outDir: resolve(appDir, "dist"),
    emptyOutDir: true,
  },
});
