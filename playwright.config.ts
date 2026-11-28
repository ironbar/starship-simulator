import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  workers: process.env.CI ? 1 : undefined,
  timeout: process.env.CI ? 90_000 : 60_000,
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  use: { baseURL: 'http://localhost:4181/preview/starship-simulator/', trace: 'retain-on-failure',
    launchOptions: process.env.CI ? { args: ['--disable-webgl'] } : undefined },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'touch', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'node tests/serve-build.mjs',
    url: 'http://localhost:4181/preview/starship-simulator/',
    reuseExistingServer: !process.env.CI,
  },
})
