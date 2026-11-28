import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  use: { baseURL: 'http://localhost:4181/preview/starship-simulator/', trace: 'retain-on-failure' },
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
