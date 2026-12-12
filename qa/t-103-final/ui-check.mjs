import { chromium } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ headless: true });
const results = [];
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 }, deviceScaleFactor: 1 });
    await page.goto(pathToFileURL(resolve('qa/t-103-spacing/fixture.html')).href);
    const measure = () => page.evaluate(() => {
      const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
      const field = rect('#metrics-to'), button = rect('#metrics-load'), result = rect('#metrics-result'), note = rect('#metrics-result + .faint'), card = rect('.card');
      return { viewport: innerWidth, documentWidth: document.documentElement.scrollWidth, mainWidth: document.querySelector('main').scrollWidth, mainClientWidth: document.querySelector('main').clientWidth, fieldToButton: button.top - field.bottom, buttonToResult: result.top - button.bottom, resultToNote: note.top - result.bottom, cardLeft: card.left, cardRight: card.right };
    });
    const filled = await measure();
    assert.ok(filled.documentWidth <= width && filled.mainWidth <= filled.mainClientWidth, JSON.stringify(filled));
    assert.ok(filled.fieldToButton >= 12 && filled.buttonToResult >= 12 && filled.resultToNote >= 12, JSON.stringify(filled));
    assert.ok(filled.cardLeft >= 0 && filled.cardRight <= width, JSON.stringify(filled));
    await page.screenshot({ path: `qa/t-103-final/metrics-${width}.png`, fullPage: true });
    await page.locator('#metrics-result').evaluate((el) => { el.textContent = ''; });
    const empty = await measure();
    assert.ok(empty.resultToNote >= 12 && empty.documentWidth <= width && empty.mainWidth <= empty.mainClientWidth, JSON.stringify(empty));
    await page.locator('#metrics-load').focus();
    assert.equal(await page.locator('#metrics-load').evaluate((el) => el.matches(':focus-visible')), true);
    await page.screenshot({ path: `qa/t-103-final/metrics-${width}-empty-focus.png`, fullPage: true });
    results.push({ width, filled, empty });
    await page.close();
  }
  console.log(JSON.stringify(results, null, 2));
} finally { await browser.close(); }
