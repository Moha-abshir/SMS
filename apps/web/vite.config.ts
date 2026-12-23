import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      workbox: {
        cleanupOutdatedCaches: true,
        navigateFallback: null,
        // Only precache static brand assets; keep HTML/entry JS network-first across deploys.
        globPatterns: ['**/*.{ico,png,svg}'],
        runtimeCaching: [{
          urlPattern: ({ request, url }) =>
            request.mode === 'navigate' &&
            url.origin === self.location.origin &&
            !url.pathname.startsWith('/api/') &&
            !url.pathname.startsWith('/assets/'),
          handler: 'NetworkFirst',
          options: {
            cacheName: 'app-shell-pages',
            networkTimeoutSeconds: 4,
            cacheableResponse: { statuses: [200] },
            expiration: { maxEntries: 20, maxAgeSeconds: 24 * 60 * 60 },
          },
        }],
      },
      devOptions: {
        enabled: false,
      },
      manifest: {
        name: 'Eldoret Muslim Academy Staff Portal',
        short_name: 'E-M-A App',
        description: 'Primary & Junior Secondary School Management System',
        start_url: '/login',
        display: 'standalone',
        theme_color: '#2563EB',
        background_color: '#0F172A',
        icons: [
          {
            src: '/logo.svg',
            sizes: '192x192',
            type: 'image/svg+xml'
          },
          {
            src: '/logo.svg',
            sizes: '512x512',
            type: 'image/svg+xml'
          }
        ]
      }
    })
  ],
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  }
});
