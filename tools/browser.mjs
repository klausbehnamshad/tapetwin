import { existsSync } from 'node:fs'
import { chromium } from 'playwright'

// Prefer the Playwright browser. An installed Chrome is sufficient on a Mac.
export const launchOptions = process.env.CHROMIUM_PATH
  ? { executablePath: process.env.CHROMIUM_PATH }
  : existsSync(chromium.executablePath()) ? { channel: 'chromium' }
  : process.platform === 'darwin' && existsSync('/Applications/Google Chrome.app')
    ? { channel: 'chrome' } : {}
