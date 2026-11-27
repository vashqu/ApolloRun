import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "APOLLORUN_");
  const proxy = { "/api": env.APOLLORUN_API_ORIGIN || "http://127.0.0.1:8000" };
  return {
    build: { license: { fileName: "third-party-licenses.txt" } },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        injectRegister: false,
        strategies: "generateSW",
        manifest: {
          id: "/",
          start_url: "/",
          scope: "/",
          name: "ApolloRun · Sunlight-aware running",
          short_name: "ApolloRun",
          description:
            "Explore sunlight and shade, plan a course and track your run.",
          display: "standalone",
          background_color: "#ffffff",
          theme_color: "#fdfdfb",
          icons: [
            { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
            { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
            {
              src: "/icons/maskable-512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ],
        },
        workbox: {
          navigateFallback: "/index.html",
          navigateFallbackDenylist: [/^\/api\//],
          globPatterns: ["**/*.{html,js,css,woff2,geojson,svg,png,webmanifest}"],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            {
              urlPattern: ({ url, sameOrigin }) =>
                sameOrigin && url.pathname === "/api/context",
              handler: "CacheFirst",
              options: {
                cacheName: "apollorun-public-overviews",
                expiration: { maxEntries: 2 },
              },
            },
          ],
        },
      }),
    ],
    server: { host: "0.0.0.0", proxy },
    preview: { host: "0.0.0.0", proxy },
  };
});
