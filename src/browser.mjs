// Real-browser checks with Playwright: click through the app like a person and screenshot it.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export async function loadPlaywright(repoDir) {
  try {
    return await import('playwright');
  } catch {}
  for (const base of [repoDir, process.cwd()].filter(Boolean)) {
    for (const name of ['playwright', '@playwright/test', 'playwright-core']) {
      try {
        const req = createRequire(path.join(base, 'package.json'));
        return await import(pathToFileURL(req.resolve(name)).href);
      } catch {}
    }
  }
  return null;
}

function locate(page, s) {
  if (s.selector) return page.locator(s.selector);
  if (s.label) return page.getByLabel(s.label, { exact: Boolean(s.exact) });
  if (s.placeholder) return page.getByPlaceholder(s.placeholder);
  if (s.role) return page.getByRole(s.role, s.name ? { name: s.name, exact: Boolean(s.exact) } : {});
  if (s.text) return page.getByText(s.text, { exact: Boolean(s.exact) });
  throw new Error('this step needs one of: selector, label, placeholder, role (+name), text');
}

function describe(s) {
  const { action, ...rest } = s;
  return `${action} ${JSON.stringify(rest)}`;
}

export function makeBrowser({ repoDir, baseUrl, shotsDir, logger }) {
  return async function browser({ name, steps }) {
    const pw = await loadPlaywright(repoDir);
    const chromium = pw?.chromium ?? pw?.default?.chromium;
    if (!chromium) return 'Playwright is not installed. Run: npx playwright install chromium (and add playwright to the factory).';
    if (!baseUrl) return 'The web app URL is unknown, so the browser cannot be used.';
    fs.mkdirSync(shotsDir, { recursive: true });
    let browser;
    const log = [];
    const consoleErrors = [];
    let ok = true;
    try {
      browser = await chromium.launch({ headless: true });
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300)); });
      page.on('pageerror', (e) => consoleErrors.push(String(e.message).slice(0, 300)));
      for (const [i, s] of steps.entries()) {
        try {
          switch (s.action) {
            case 'goto':
              await page.goto(new URL(s.url || '/', baseUrl).href, { waitUntil: 'domcontentloaded', timeout: 30000 });
              await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
              break;
            case 'click':
              await locate(page, s).first().click({ timeout: 10000 });
              await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
              break;
            case 'fill':
              await locate(page, s).first().fill(String(s.value ?? ''), { timeout: 10000 });
              break;
            case 'select':
              await locate(page, s).first().selectOption(String(s.value), { timeout: 10000 });
              break;
            case 'press':
              await page.keyboard.press(String(s.key || 'Enter'));
              break;
            case 'expect_text':
              await page.getByText(String(s.text), { exact: Boolean(s.exact) }).first().waitFor({ timeout: 10000 });
              break;
            case 'expect_no_text':
              await page.waitForTimeout(500);
              if (await page.getByText(String(s.text)).count()) throw new Error(`"${s.text}" is on the page`);
              break;
            case 'wait':
              await page.waitForTimeout(Math.min(Number(s.ms) || 1000, 10000));
              break;
            case 'screenshot':
              break;
            default:
              throw new Error(`unknown action "${s.action}"`);
          }
          log.push(`${i + 1}. ok      ${describe(s)}`);
        } catch (err) {
          ok = false;
          log.push(`${i + 1}. FAILED  ${describe(s)}: ${String(err.message).split('\n')[0]}`);
          break;
        }
      }
      const file = `${Date.now()}-${String(name).replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 40)}.png`;
      await page.screenshot({ path: path.join(shotsDir, file), fullPage: true }).catch(() => {});
      const text = (await page.innerText('body').catch(() => '')).slice(0, 2500);
      const result = { ok, url: page.url(), steps: log, screenshot: `factory-logs/screenshots/${file}`, console_errors: consoleErrors.slice(0, 8), page_text: text };
      logger?.event('browser', { name, ok, screenshot: result.screenshot, steps: log });
      return result;
    } catch (err) {
      return `Browser error: ${err.message}`;
    } finally {
      await browser?.close().catch(() => {});
    }
  };
}
