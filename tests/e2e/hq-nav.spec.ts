import { test, expect, type Page } from '@playwright/test';

// Hồi quy bố cục lối vào Hypexus (#hq-link) và thanh điều hướng trên 1680 / 1440 / 1024 / 768 / 390,
// ngôn ngữ vi / en / th, cả lúc mở rộng toolbar / popover / phone sheets và khi chuyển 2D / 3D.
const LANGS = ['vi', 'en', 'th'] as const;
const VIEWPORTS = [
  { name: '1680-expanded-labels', width: 1680, height: 900 },
  { name: '1440-desktop', width: 1440, height: 900 },
  { name: '1024-compact', width: 1024, height: 768 },
  { name: '768-tablet', width: 768, height: 900 },
  { name: '390-phone', width: 390, height: 844 },
] as const;

type OfficeDebug = { workers?: Map<string, unknown>; pauseDemo?: () => void };

async function runViewportAudit(page: Page, ctx: string, opts: { expectToolbar: boolean; interactive: boolean }) {
  const failures = await page.evaluate(async ({ label, expectToolbar, interactive }) => {
    const errs: string[] = [];
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const isVis = (el: Element | null): el is HTMLElement => {
      if (!(el instanceof HTMLElement)) return false;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
      const r = el.getBoundingClientRect();
      return r.width > 0.5 && r.height > 0.5;
    };
    const intersects = (a: DOMRect, b: DOMRect, tol = 1) => (
      a.left < b.right - tol && a.right > b.left + tol && a.top < b.bottom - tol && a.bottom > b.top + tol
    );
    const hitSelf = (el: Element) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return Boolean(hit && (hit === el || el.contains(hit)));
    };

    const checkLayout = (phase: string, needToolbar: boolean) => {
      void document.body.offsetHeight;
      const vw = window.innerWidth;
      const topbarEl = document.querySelector<HTMLElement>('header.topbar');
      if (!topbarEl) { errs.push(`${phase}: thiếu header.topbar`); return; }
      const tbRect = topbarEl.getBoundingClientRect();
      const hqEl = document.getElementById('hq-link');
      if (!hqEl || !isVis(hqEl)) {
        errs.push(`${phase}: #hq-link phải luôn hiển thị (không được ẩn để né lỗi)`);
        return;
      }
      const hqRect = hqEl.getBoundingClientRect();
      if (hqEl.getAttribute('href') !== '/hq') errs.push(`${phase}: #hq-link href=${hqEl.getAttribute('href')}`);
      if (hqRect.width < 32 || hqRect.height < 28) errs.push(`${phase}: #hq-link quá nhỏ (${Math.round(hqRect.width)}x${Math.round(hqRect.height)})`);
      if (!hitSelf(hqEl)) errs.push(`${phase}: #hq-link bị phần tử khác che khi bấm`);
      if (hqRect.left < tbRect.left - 1 || hqRect.right > tbRect.right + 1) {
        errs.push(`${phase}: #hq-link tràn ngoài topbar (${Math.round(hqRect.left)}..${Math.round(hqRect.right)} vs ${Math.round(tbRect.left)}..${Math.round(tbRect.right)})`);
      }
      if (topbarEl.scrollWidth > topbarEl.clientWidth + 1) {
        errs.push(`${phase}: .topbar tràn ngang (${topbarEl.scrollWidth} > ${topbarEl.clientWidth})`);
      }

      const items: Array<{ name: string; rect: DOMRect }> = [];
      const addItem = (name: string, el: Element | null) => { if (isVis(el)) items.push({ name, rect: el.getBoundingClientRect() }); };
      addItem('.tb-brand', topbarEl.querySelector('.tb-brand'));
      addItem('.tb-view', topbarEl.querySelector('.tb-view'));
      for (const child of Array.from(topbarEl.querySelectorAll('.tb-actions > *'))) {
        if (child.classList.contains('pop-wrap')) {
          const trigger = child.querySelector(':scope > button, :scope > a');
          if (trigger) addItem(trigger.id ? `#${trigger.id}` : trigger.className, trigger);
        } else {
          addItem(child.id ? `#${child.id}` : child.className, child);
        }
      }

      for (let i = 0; i < items.length; i += 1) {
        const a = items[i];
        if (a.rect.left < -1 || a.rect.right > vw + 1 || a.rect.top < -1 || a.rect.bottom > tbRect.bottom + 2) {
          errs.push(`${phase}: ${a.name} tràn mép (${Math.round(a.rect.left)}..${Math.round(a.rect.right)}/${vw})`);
        }
        for (let j = i + 1; j < items.length; j += 1) {
          const b = items[j];
          if (intersects(a.rect, b.rect, 1)) errs.push(`${phase}: ${a.name} đè lên ${b.name}`);
        }
      }

      const toolbarEl = document.querySelector('.toolbar');
      if (needToolbar) {
        if (!isVis(toolbarEl)) errs.push(`${phase}: .toolbar phải hiển thị ở chế độ 3D`);
        else if (intersects(hqRect, toolbarEl.getBoundingClientRect(), 0)) errs.push(`${phase}: #hq-link đè lên .toolbar`);
      }

      const isPhone = document.documentElement.classList.contains('is-phone');
      const phoneTabsEl = document.querySelector('.ph-tabs');
      if (isPhone) {
        if (!isVis(phoneTabsEl)) errs.push(`${phase}: .ph-tabs phải hiển thị ở chế độ điện thoại`);
        else if (intersects(hqRect, phoneTabsEl.getBoundingClientRect(), 0)) errs.push(`${phase}: #hq-link đè lên .ph-tabs`);
      }
    };

    const checkPanelClear = (phase: string, sel: string) => {
      void document.body.offsetHeight;
      const hq = document.getElementById('hq-link');
      const panel = document.querySelector<HTMLElement>(sel);
      if (!panel || panel.hidden) { errs.push(`${phase}: ${sel} không mở ra`); return; }
      const st = getComputedStyle(panel);
      const r = panel.getBoundingClientRect();
      if (st.display === 'none' || st.visibility === 'hidden' || r.width < 1 || r.height < 1) {
        errs.push(`${phase}: ${sel} không hiển thị (${st.display}, ${Math.round(r.width)}x${Math.round(r.height)})`);
        return;
      }
      if (hq && isVis(hq) && intersects(hq.getBoundingClientRect(), r, 1)) {
        errs.push(`${phase}: #hq-link đè lên ${sel}`);
      }
    };

    const press = (phase: string, sel: string) => {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el || !isVis(el)) { errs.push(`${phase}: ${sel} không hiển thị để bấm`); return null; }
      if (!hitSelf(el)) errs.push(`${phase}: ${sel} bị phần tử khác che khuất`);
      el.click();
      return el;
    };

    checkLayout(`${label} (mặc định)`, expectToolbar);
    if (!interactive) return errs;

    // 1. Mở rộng nhãn trên thanh camera toolbar ở các góc nhìn nhãn dài.
    for (const view of ['desks', 'meeting']) {
      const sel = `.toolbar .seg-btn[data-view="${view}"]`;
      const btn = press(`${label} (chọn ${view})`, sel);
      if (btn) {
        await wait(60);
        if (btn.getAttribute('aria-pressed') !== 'true') errs.push(`${label}: ${sel} không bật aria-pressed`);
        checkLayout(`${label} (toolbar mở rộng: ${view})`, true);
      }
    }

    // 2. Mở rộng popover Cài đặt (#pop-look) và Gói usage (#pop-plan).
    if (press(`${label} (mở cài đặt)`, '#btn-look')) {
      await wait(40);
      checkPanelClear(`${label} (mở cài đặt)`, '#pop-look');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await wait(20);
    }

    if (press(`${label} (mở gói usage)`, '#btn-plan')) {
      await wait(40);
      checkPanelClear(`${label} (mở gói usage)`, '#pop-plan');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await wait(20);
    }

    // 3. Trên điện thoại (<= 720px): mở rộng các sheet Tổng quan và Hoạt động.
    if (window.innerWidth <= 720) {
      if (press(`${label} (mở tab Tổng quan)`, '.ph-tab[data-tab="home"]')) {
        await wait(40);
        checkLayout(`${label} (mở sheet Tổng quan)`, false);
        checkPanelClear(`${label} (sheet Tổng quan)`, '#ph-home');
      }
      if (press(`${label} (mở tab Hoạt động)`, '.ph-tab[data-tab="activity"]')) {
        await wait(40);
        checkLayout(`${label} (mở sheet Hoạt động)`, false);
        checkPanelClear(`${label} (sheet Hoạt động)`, '#feed');
      }
      press(`${label} (đóng tab Hoạt động)`, '.ph-tab[data-tab="activity"]');
      await wait(40);
    }

    return errs;
  }, { label: ctx, expectToolbar: opts.expectToolbar, interactive: opts.interactive });

  expect(failures, `${ctx}: lỗi bố cục`).toEqual([]);
}

test.use({ deviceScaleFactor: 1 });

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    try {
      localStorage.setItem('office-tips', 'seen');
      localStorage.setItem('office-lite', 'off');
      localStorage.setItem('office-quality', 'low');
      localStorage.setItem('office-autocam', 'off');
    } catch { /* private mode */ }
  });
});

for (const lang of LANGS) {
  test(`nút Hypexus không đè nav ở 1680/1440/1024/768/390 (${lang}), cả khi mở rộng`, async ({ page }) => {
    test.setTimeout(240_000);
    page.setDefaultTimeout(45_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/?demo&debug&layout=cozy&lang=${lang}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await page.waitForFunction(() => Boolean((window as unknown as { __office?: OfficeDebug }).__office?.workers?.size), null, { timeout: 90_000 });
    await page.evaluate(() => {
      (window as unknown as { __office?: OfficeDebug }).__office?.pauseDemo?.();
      const planBtn = document.getElementById('btn-plan');
      if (planBtn) planBtn.hidden = false;
    });

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await runViewportAudit(page, `${lang}@${vp.name}`, { expectToolbar: true, interactive: true });
    }

    // Chuyển sang chế độ 2D và kiểm chứng lại trên các bề rộng chính.
    await page.evaluate(() => document.querySelector<HTMLElement>('.tb-view [data-view="2d"]')?.click());
    for (const vp of [VIEWPORTS[4], VIEWPORTS[3], VIEWPORTS[2], VIEWPORTS[1]]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await runViewportAudit(page, `${lang}@${vp.name} (2D)`, { expectToolbar: false, interactive: false });
    }

    expect(errors).toEqual([]);
  });
}
