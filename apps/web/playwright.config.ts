import { defineConfig, devices } from '@playwright/test';

// E2E: echte API + Datenbank (Docker-PostGIS lokal) + gebaute PWA. Vorher: npm run build -w @chacra/web
export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:3100',
    ...devices['Pixel 7'],
    // Systemeigener Chrome, falls vorhanden (CHROME_PATH), sonst Playwright-Chromium
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
    permissions: ['geolocation'],
    geolocation: { latitude: -10.735, longitude: -75.255, accuracy: 5 },
    locale: 'es-PE',
    serviceWorkers: 'allow',
  },
  webServer: {
    command: 'bash e2e/start-server.sh',
    url: 'http://localhost:3100/health',
    timeout: 180_000,
    reuseExistingServer: false,
    stdout: 'pipe',
  },
});
