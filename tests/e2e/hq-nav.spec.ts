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

async function assertLayout(
  page: Page,
  phase: string,
  expectToolbar: boolean,
  hoverTarget?: string,
) {
  const failures = await page.evaluate(({ label, needToolbar, targetSel }) => {
    const errs: string[] = [];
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

    void document.body.offsetHeight;
    const vw = window.innerWidth;
    const topbarEl = document.querySelector<HTMLElement>('header.topbar');
    if (!topbarEl) { errs.push(`${label}: thiếu header.topbar`); return errs; }
    const tbRect = topbarEl.getBoundingClientRect();
    const hqEl = document.getElementById('hq-link');
    if (!hqEl || !isVis(hqEl)) {
      errs.push(`${label}: #hq-link phải luôn hiển thị (không được ẩn để né lỗi)`);
      return errs;
    }
    const hqRect = hqEl.getBoundingClientRect();
    if (hqEl.getAttribute('href') !== '/hq') errs.push(`${label}: #hq-link href=${hqEl.getAttribute('href')}`);
    if (hqRect.width < 32 || hqRect.height < 28) errs.push(`${label}: #hq-link quá nhỏ (${Math.round(hqRect.width)}x${Math.round(hqRect.height)})`);
    if (!hitSelf(hqEl)) errs.push(`${label}: #hq-link bị phần tử khác che khi bấm`);
    if (hqRect.left < tbRect.left - 1 || hqRect.right > tbRect.right + 1) {
      errs.push(`${label}: #hq-link tràn ngoài topbar (${Math.round(hqRect.left)}..${Math.round(hqRect.right)} vs ${Math.round(tbRect.left)}..${Math.round(tbRect.right)})`);
    }
    if (topbarEl.scrollWidth > topbarEl.clientWidth + 1) {
      errs.push(`${label}: .topbar tràn ngang (${topbarEl.scrollWidth} > ${topbarEl.clientWidth})`);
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
        errs.push(`${label}: ${a.name} tràn mép (${Math.round(a.rect.left)}..${Math.round(a.rect.right)}/${vw})`);
      }
      for (let j = i + 1; j < items.length; j += 1) {
        const b = items[j];
        if (intersects(a.rect, b.rect, 1)) errs.push(`${label}: ${a.name} đè lên ${b.name}`);
      }
    }

    const toolbarEl = document.querySelector<HTMLElement>('.toolbar');
    if (needToolbar) {
      if (!isVis(toolbarEl)) errs.push(`${label}: .toolbar phải hiển thị ở chế độ 3D`);
      else if (intersects(hqRect, toolbarEl.getBoundingClientRect(), 0)) errs.push(`${label}: #hq-link đè lên .toolbar`);
    }

    if (targetSel) {
      const button = document.querySelector<HTMLElement>(targetSel);
      const span = button?.querySelector<HTMLElement>(':scope > span:last-child');
      if (!toolbarEl?.classList.contains('tb-pinned')) errs.push(`${label}: .toolbar chưa ghim .tb-pinned`);
      if (!button || !isVis(button)) errs.push(`${label}: ${targetSel} không hiển thị`);
      else {
        if (intersects(hqRect, button.getBoundingClientRect(), 0)) errs.push(`${label}: #hq-link đè lên ${targetSel}`);
        if (!hitSelf(button)) errs.push(`${label}: ${targetSel} bị che khi toolbar đang ghim mở rộng`);
      }
      if (!span || !isVis(span)) errs.push(`${label}: nhãn của ${targetSel} không hiển thị`);
      else if (intersects(hqRect, span.getBoundingClientRect(), 0)) errs.push(`${label}: #hq-link đè lên nhãn của ${targetSel}`);
    }

    const isPhone = document.documentElement.classList.contains('is-phone');
    const phoneTabsEl = document.querySelector('.ph-tabs');
    if (isPhone) {
      if (!isVis(phoneTabsEl)) errs.push(`${label}: .ph-tabs phải hiển thị ở chế độ điện thoại`);
      else if (intersects(hqRect, phoneTabsEl.getBoundingClientRect(), 0)) errs.push(`${label}: #hq-link đè lên .ph-tabs`);
    }

    return errs;
  }, { label: phase, needToolbar: expectToolbar, targetSel: hoverTarget ?? null });

  expect(failures, `${phase}: lỗi bố cục`).toEqual([]);
}

async function checkPopovers(page: Page, ctx: string) {
  const failures = await page.evaluate(async (label) => {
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

    for (const [btnSel, panelSel, desc] of [
      ['#btn-look', '#pop-look', 'cài đặt'],
      ['#btn-plan', '#pop-plan', 'gói usage'],
    ] as const) {
      const trigger = document.querySelector<HTMLElement>(btnSel);
      if (!trigger || !isVis(trigger)) { errs.push(`${label} (mở ${desc}): ${btnSel} không hiển thị`); continue; }
      if (!hitSelf(trigger)) errs.push(`${label} (mở ${desc}): ${btnSel} bị che khuất`);
      trigger.click();
      await wait(40);
      void document.body.offsetHeight;
      const hq = document.getElementById('hq-link');
      const panel = document.querySelector<HTMLElement>(panelSel);
      if (!panel || panel.hidden || !isVis(panel)) {
        errs.push(`${label} (mở ${desc}): ${panelSel} không mở ra`);
      } else if (hq && isVis(hq)) {
        if (intersects(hq.getBoundingClientRect(), panel.getBoundingClientRect(), 1)) errs.push(`${label} (mở ${desc}): #hq-link đè lên ${panelSel}`);
        if (!hitSelf(hq)) errs.push(`${label} (mở ${desc}): #hq-link bị che khi mở ${panelSel}`);
      }
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await wait(20);
    }
    return errs;
  }, ctx);

  expect(failures, `${ctx}: lỗi popover`).toEqual([]);
}

async function assertPanelClear(page: Page, phase: string, sel: string) {
  const failures = await page.evaluate(({ label, selector }) => {
    const errs: string[] = [];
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

    void document.body.offsetHeight;
    const hq = document.getElementById('hq-link');
    const panel = document.querySelector<HTMLElement>(selector);
    if (!panel || panel.hidden || !isVis(panel)) {
      errs.push(`${label}: ${selector} không mở ra`);
      return errs;
    }
    if (hq && isVis(hq)) {
      if (intersects(hq.getBoundingClientRect(), panel.getBoundingClientRect(), 1)) errs.push(`${label}: #hq-link đè lên ${selector}`);
      if (!hitSelf(hq)) errs.push(`${label}: #hq-link bị che khi mở ${selector}`);
    }
    return errs;
  }, { label: phase, selector: sel });

  expect(failures, `${phase}: lỗi panel`).toEqual([]);
}

async function waitForToolbarLabelExpanded(page: Page, sel: string) {
  await page.waitForFunction((selector) => {
    const bar = document.querySelector<HTMLElement>('.toolbar');
    const btn = document.querySelector<HTMLElement>(selector);
    const span = btn?.querySelector<HTMLElement>(':scope > span:last-child');
    if (!bar || !btn || !span) return false;
    if (!bar.classList.contains('tb-pinned') || !bar.style.right) return false;
    const st = getComputedStyle(span);
    const rect = span.getBoundingClientRect();
    if (st.display === 'none' || st.visibility === 'hidden') return false;
    if (Number.parseFloat(st.opacity) < 0.99) return false;
    if (Number.parseFloat(st.marginLeft) < 6.5) return false;
    if (rect.width <= 1 || rect.height <= 1) return false;
    if (span.scrollWidth > 0 && rect.width < span.scrollWidth - 1) return false;
    const seg = bar.querySelector<HTMLElement>('.tb-seg') || bar;
    const running = seg.getAnimations({ subtree: true }).some((a) => a.playState === 'running');
    return !running;
  }, sel, { timeout: 10_000 });
}

async function runViewportAudit(page: Page, ctx: string, opts: { expectToolbar: boolean; interactive: boolean; width: number }) {
  await assertLayout(page, `${ctx} (mặc định)`, opts.expectToolbar);
  if (!opts.interactive) return;

  const hqLink = page.locator('#hq-link');
  const toolbar = page.locator('.toolbar');

  // 1. Mở rộng nhãn trên thanh camera toolbar ở các góc nhìn nhãn dài.
  // Trên desktop/tablet (> 720px), dùng locator.hover() thật để phát pointerenter ghim .toolbar.tb-pinned
  // (camera-bar.js:38-43) và chờ transition 240ms mở nhãn (stage.css:17-18) kết thúc rồi mới đo.
  if (opts.width > 720) {
    for (const view of ['desks', 'meeting'] as const) {
      const sel = `.toolbar .seg-btn[data-view="${view}"]`;
      const btn = page.locator(sel);

      await btn.hover();
      await expect(toolbar, `${ctx}: hover ${view} phải ghim .toolbar.tb-pinned`).toHaveClass(/\btb-pinned\b/);
      await waitForToolbarLabelExpanded(page, sel);
      await assertLayout(page, `${ctx} (hover toolbar mở rộng: ${view})`, true, sel);
    }

    // Kiểm tra khả năng bấm thực sự của #hq-link qua Playwright actionability và xác nhận toolbar nhả ghim khi rời chuột.
    await hqLink.click({ trial: true });
    await page.mouse.move(1, 1);
    await expect(toolbar, `${ctx}: .toolbar phải nhả .tb-pinned khi chuột rời khỏi`).not.toHaveClass(/\btb-pinned\b/);
  } else {
    // Trên điện thoại (<= 720px): nhãn .seg-btn bị ẩn theo stage.css:58, kiểm chọn góc nhìn và khả năng bấm #hq-link.
    for (const view of ['desks', 'meeting'] as const) {
      const btn = page.locator(`.toolbar .seg-btn[data-view="${view}"]`);
      await btn.click();
      await expect(btn).toHaveAttribute('aria-pressed', 'true');
      await assertLayout(page, `${ctx} (chọn toolbar: ${view})`, true);
    }
    await hqLink.click({ trial: true });
  }

  // 2. Mở rộng popover Cài đặt (#pop-look) và Gói usage (#pop-plan).
  await checkPopovers(page, ctx);

  // 3. Trên điện thoại (<= 720px): mở rộng các sheet Tổng quan và Hoạt động.
  if (opts.width <= 720) {
    await page.locator('.ph-tab[data-tab="home"]').click();
    await assertLayout(page, `${ctx} (mở sheet Tổng quan)`, false);
    await assertPanelClear(page, `${ctx} (sheet Tổng quan)`, '#ph-home');

    await page.locator('.ph-tab[data-tab="activity"]').click();
    await assertLayout(page, `${ctx} (mở sheet Hoạt động)`, false);
    await assertPanelClear(page, `${ctx} (sheet Hoạt động)`, '#feed');

    await page.locator('.ph-tab[data-tab="activity"]').click();
    await expect(page.locator('#feed')).not.toHaveClass(/\bph-open\b/);
  }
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
    test.setTimeout(300_000);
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
      await runViewportAudit(page, `${lang}@${vp.name}`, { expectToolbar: true, interactive: true, width: vp.width });
    }

    // Chuyển sang chế độ 2D và kiểm chứng lại trên các bề rộng chính.
    await page.evaluate(() => document.querySelector<HTMLElement>('.tb-view [data-view="2d"]')?.click());
    for (const vp of [VIEWPORTS[4], VIEWPORTS[3], VIEWPORTS[2], VIEWPORTS[1]]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await runViewportAudit(page, `${lang}@${vp.name} (2D)`, { expectToolbar: false, interactive: false, width: vp.width });
    }

    expect(errors).toEqual([]);
  });
}
