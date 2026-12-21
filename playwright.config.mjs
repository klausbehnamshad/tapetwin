import { defineConfig } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchOptions } from './tools/browser.mjs'

const root = fileURLToPath(new URL('.', import.meta.url))
const vite = join(root, 'node_modules', 'vite', 'bin', 'vite.js')
const port = 4173
const baseURL = 'http://127.0.0.1:' + port

export default defineConfig({
  testDir: join(root, 'tests'),
  testMatch: '**/*.spec.ts',
  workers: 1,
  reporter: 'list',
  outputDir: join(mkdtempSync(join(tmpdir(), 'tapetwin-p6-')), 'results'),
  use: {
    browserName: 'chromium',
    launchOptions,
    baseURL,
    acceptDownloads: true,
    serviceWorkers: 'block',
    locale: 'de-DE',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: `"${process.execPath}" "${vite}" preview "${root}" --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: false,
  },
})
