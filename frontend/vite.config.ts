import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const companyName = env.VITE_COMPANY_NAME || 'Glass Technology (MENA) L.L.C'
  const appShortName = env.VITE_APP_SHORT_NAME || 'GT-E&I,IT_MMS'
  const appName      = env.VITE_APP_NAME      || 'GT-E&I,IT Maintenance Management System'
  // Browser-tab / home-screen title: Vite only fills %VITE_APP_SHORT_NAME% in index.html when the variable is set
  // (e.g. in Vercel). Without it the raw "%VITE_APP_SHORT_NAME%" showed in the tab — fill in the default here.
  const escHtml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
  const appTitle = {
    name: 'app-title',
    transformIndexHtml: { order: 'post' as const, handler: (html: string) => html.split('%VITE_APP_SHORT_NAME%').join(escHtml(appShortName)) },
  }

  return {
    plugins: [
      react(),
      tailwindcss(),
      appTitle,
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.svg', 'pwa-icon.svg', 'pwa-icon-maskable.svg'],
        manifest: {
          name: appName,
          short_name: appShortName,
          description: `Maintenance Management System for ${companyName}`,
          theme_color: '#1e3a5f',
          background_color: '#1e3a5f',
          display: 'standalone',
          orientation: 'portrait',
          scope: '/',
          start_url: '/',
          icons: [
            {
              src: 'pwa-icon.svg',
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'any',
            },
            {
              src: 'pwa-icon-maskable.svg',
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024, // 5 MB — large bundle due to jsPDF
          globPatterns: ['**/*.{js,css,html,svg,ico}'],
          // a new version replaces the old offline copy right away (no mix of old page + new files)
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          navigateFallbackDenylist: [/^\/api\//],
          runtimeCaching: [
            {
              urlPattern: /\/api\//,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'api-cache',
                networkTimeoutSeconds: 10,
                expiration: { maxEntries: 100, maxAgeSeconds: 300 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
          ],
        },
      }),
    ],
    build: {
      assetsDir: '_assets',
    },
    server: {
      port: 3000,
      proxy: {
        '/api': {
          target: 'http://localhost:5001',
          changeOrigin: true,
        },
      },
    },
  }
})
