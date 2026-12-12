import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: './test/browser', use: { baseURL: 'http://127.0.0.1:4173' },
  webServer: { command: 'npm run dev -- --port 4173 --strictPort', url: 'http://127.0.0.1:4173', reuseExistingServer: false },
  projects: [{ name: 'desktop', use: { viewport: { width: 1280, height: 900 } } }, { name: 'mobile', use: { viewport: { width: 390, height: 844 } } }],
});
