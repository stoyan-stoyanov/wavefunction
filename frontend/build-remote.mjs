// Bundle only the remote entry and its shared presentation components.
import { build } from "vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

const root = import.meta.dirname;
await build({
  root,
  configFile: false,
  resolve: { alias: { "@": path.join(root, "src") } },
  publicDir: false,
  plugins: [react(), tailwindcss()],
  build: {
    outDir: path.join(root, "../remote/dist"),
    emptyOutDir: false,
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    rollupOptions: {
      input: path.join(root, "src/remote/entry.tsx"),
      preserveEntrySignatures: "strict",
      output: {
        entryFileNames: "workspace.js",
        assetFileNames: (asset) =>
          asset.names[0]?.endsWith(".css") ? "workspace.css" : "assets/[name]-[hash][extname]",
      },
    },
  },
});
