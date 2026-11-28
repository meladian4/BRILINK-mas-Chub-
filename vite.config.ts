import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'bigbook-logo.png'],
      manifest: {
        name: 'BigBook',
        short_name: 'BigBook',
        description: 'BigBook — Sistem Manajemen Operasional & Keuangan 8 Cabang',
        theme_color: '#102A56',
        background_color: '#F3F6FA',
        display: 'standalone',
        orientation: 'portrait-primary',
        lang: 'id',
        icons: [
          {
            src: 'bigbook-logo.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
      // Online-only policy: never cache API data or queue offline mutations
      workbox: {
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [],
      },
    }),
  ],
  build: {
    chunkSizeWarningLimit: 1200,
  },
});
