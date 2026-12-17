import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, normalizePath, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = __dirname;

const SERVICE_ADAPTER = normalizePath(path.resolve(rootDir, "src/hybrid/serviceAdapter.ts"));
const MOBILE_ADAPTER = normalizePath(path.resolve(rootDir, "src/hybrid/mobileAdapter.tsx"));
const DRIVE_ADAPTER = normalizePath(path.resolve(rootDir, "src/hybrid/googleDriveAdapter.ts"));
const BRAND_ADAPTER = normalizePath(path.resolve(rootDir, "src/hybrid/brandAssetAdapter.ts"));
const FIREBASE_AUTH_STUB = normalizePath(path.resolve(rootDir, "src/hybrid/firebaseAuthStub.ts"));
const SMARTPRO_ADAPTER = normalizePath(path.resolve(rootDir, "src/hybrid/smartProOfflineAdapter.tsx"));

const TARGET_FIREBASE = path.resolve(rootDir, "src/firebase.ts");
const TARGET_MOBILE_DIR = path.resolve(rootDir, "src/mobile");
const TARGET_DRIVE = path.resolve(rootDir, "src/services/googleDrive.ts");
const TARGET_BRAND = path.resolve(rootDir, "src/utils/appBrand.ts");
const TARGET_SMARTPRO = path.resolve(rootDir, "src/components/erp/SmartProControlScreen.tsx");

function nasqoHybridIsolationPlugin(): Plugin {
  return {
    name: "nasqo-hybrid-isolation",
    enforce: "pre",
    resolveId(source, importer) {
      if (source === "firebase/auth" || source === "firebase/app") {
        return FIREBASE_AUTH_STUB;
      }
      if (!importer || !source.startsWith(".")) return null;
      const baseDir = path.dirname(importer.split("?")[0]);
      const resolved = path.resolve(baseDir, source);
      const clean = resolved.replace(/\.(ts|tsx|js|jsx)$/, "");

      if (clean === TARGET_FIREBASE.replace(/\.ts$/, "")) {
        return SERVICE_ADAPTER;
      }
      if (clean === TARGET_MOBILE_DIR || clean === path.join(TARGET_MOBILE_DIR, "index")) {
        return MOBILE_ADAPTER;
      }
      if (clean === TARGET_DRIVE.replace(/\.ts$/, "")) {
        return DRIVE_ADAPTER;
      }
      if (clean === TARGET_BRAND.replace(/\.ts$/, "")) {
        return BRAND_ADAPTER;
      }
      if (clean === TARGET_SMARTPRO.replace(/\.tsx$/, "")) {
        return SMARTPRO_ADAPTER;
      }
      return null;
    },
  };
}

export default defineConfig({
  base: "./",
  publicDir: false,
  define: {
    "import.meta.env.VITE_NASQO_HYBRID": JSON.stringify("1"),
  },
  plugins: [nasqoHybridIsolationPlugin(), react()],
  build: {
    // Android's API level does not guarantee an updated WebView. Keep the
    // offline bundle parseable by the WebView 83 used by our Android test device.
    target: ["es2020", "chrome83"],
    cssTarget: "chrome83",
    outDir: "dist/hybrid",
    emptyOutDir: true,
    assetsDir: "assets",
    sourcemap: false,
    cssCodeSplit: false,
    rollupOptions: {
      input: path.resolve(rootDir, "hybrid.html"),
      output: {
        entryFileNames: "assets/nasqo-hybrid-[hash].js",
        chunkFileNames: "assets/chunk-[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});
