import { expect, test, type Page } from '@playwright/test';
import { makePdf, makePng } from './fixtures';

interface Debug {
  state: {
    seatId: string | null;
    acuity: number;
    audience: number;
    viewMode: string;
    presetId: string;
    panelOpen: boolean;
    room: { layout: string; width: number; chairs: number };
  };
  stats: { people: number; chairs: number; desks: number; frames: number; fov: number; yaw: number; pitch: number };
  slide: { index: number; count: number; name: string; kind: string };
  layout: { rows: number; capacity: number; seats: number };
}

async function debug(page: Page): Promise<Debug> {
  return page.evaluate(() => {
    const d = (window as unknown as { __presenxr: Debug }).__presenxr;
    return { state: d.state, stats: d.stats, slide: d.slide, layout: d.layout };
  });
}

async function boot(page: Page) {
  await page.goto('/');
  await expect.poll(async () => (await debug(page)).stats.frames).toBeGreaterThan(0);
}

async function metric(page: Page, attr: 'minPx' | 'verdict') {
  return page.locator('#metrics').getAttribute(`data-${attr === 'minPx' ? 'min-px' : 'verdict'}`);
}

test.beforeEach(async ({ page }) => {
  // start every test from a clean slate (localStorage + IndexedDB)
  await page.goto('/');
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase('presen-xr');
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  });
});

test('renders the 3D room with the demo deck', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await boot(page);
  await expect(page).toHaveTitle(/Presen XR/);
  await expect(page.locator('#webgl-error')).toBeHidden();
  await expect(page.locator('#view-label')).toHaveText('聴衆視点 · 6E');
  await expect(page.locator('#slide-count')).toHaveText('1 / 6');
  await expect(page.locator('#readout')).toContainText('読める最小文字');

  const d = await debug(page);
  expect(d.stats.chairs).toBe(99);
  expect(d.stats.desks).toBeGreaterThan(0);
  // 75% of 99 seats, minus the viewer's own seat if it was picked
  expect(d.stats.people).toBeGreaterThanOrEqual(73);
  expect(d.stats.people).toBeLessThanOrEqual(74);

  // the centre of the view (the screen) must actually have pixels drawn, not a flat colour
  const sample = await page.evaluate(() =>
    (window as unknown as { __presenxr: { sample(n: number): { mean: number; variance: number } } }).__presenxr.sample(64),
  );
  expect(sample.mean).toBeGreaterThan(40);
  expect(sample.variance).toBeGreaterThan(10);
  expect(errors).toEqual([]);
});

test('slide navigation via buttons and keyboard', async ({ page }) => {
  await boot(page);
  const count = page.locator('#slide-count');
  await expect(page.locator('#btn-prev')).toBeDisabled();
  await page.locator('#btn-next').click();
  await expect(count).toHaveText('2 / 6');
  await page.locator('#view').focus();
  await page.keyboard.press('PageDown');
  await expect(count).toHaveText('3 / 6');
  await page.keyboard.press('n');
  await expect(count).toHaveText('4 / 6');
  await page.keyboard.press('p');
  await expect(count).toHaveText('3 / 6');
  await page.keyboard.press('End');
  await expect(count).toHaveText('6 / 6');
  await expect(page.locator('#btn-next')).toBeDisabled();
  await page.keyboard.press('PageDown');
  await expect(count).toHaveText('6 / 6');
  await page.keyboard.press('Home');
  await expect(count).toHaveText('1 / 6');
  await expect(page.locator('#view')).toHaveAttribute('data-slide', '1');
});

test('picking a seat moves the camera and changes legibility', async ({ page }) => {
  await boot(page);
  await page.locator('button.seat[data-seat="1E"]').click();
  await expect(page.locator('#view-label')).toHaveText('聴衆視点 · 1E');
  await expect(page.locator('#seat-out')).toHaveText('1E');
  await expect(page.locator('button.seat[data-seat="1E"]')).toHaveClass(/mine/);
  const front = Number(await metric(page, 'minPx'));

  await page.locator('button.seat[data-seat="11A"]').click();
  await expect(page.locator('#view-label')).toHaveText('聴衆視点 · 11A');
  const back = Number(await metric(page, 'minPx'));
  expect(back).toBeGreaterThan(front * 2);
  expect((await debug(page)).state.seatId).toBe('11A');
  // the viewer's own seat is never occupied
  await expect(page.locator('button.seat[data-seat="11A"]')).not.toHaveClass(/taken/);
});

test('audience slider adds and removes people', async ({ page }) => {
  await boot(page);
  await page.locator('#audience').fill('0');
  await expect.poll(async () => (await debug(page)).stats.people).toBe(0);
  await expect(page.locator('#audience-out')).toHaveText('0%');
  await expect(page.locator('button.seat.taken')).toHaveCount(0);
  await page.locator('#audience').fill('100');
  await expect.poll(async () => (await debug(page)).stats.people).toBe(98);
  await expect(page.locator('button.seat.taken')).toHaveCount(98);
});

test('presets, layout and dimensions rebuild the room', async ({ page }) => {
  await boot(page);
  await page.locator('#preset').selectOption('hall');
  await expect.poll(async () => (await debug(page)).stats.chairs).toBe(600);
  let d = await debug(page);
  expect(d.state.room.layout).toBe('theater');
  expect(d.stats.desks).toBe(0);
  await expect(page.locator('#layout')).toHaveValue('theater');
  await expect(page.locator('button.seat[data-seat]')).toHaveCount(600);

  await page.locator('#preset').selectOption('small');
  await expect.poll(async () => (await debug(page)).stats.chairs).toBe(36);

  // switch layout → custom, desks appear / disappear
  await page.locator('#layout').selectOption('theater');
  await expect.poll(async () => (await debug(page)).stats.desks).toBe(0);
  await expect(page.locator('#preset')).toHaveValue('custom');

  // edit a dimension
  await page.locator('#dims summary').click();
  await page.locator('[data-room="depth"]').fill('20');
  await page.locator('[data-room="depth"]').dispatchEvent('change');
  await expect.poll(async () => (await debug(page)).layout.capacity).toBeGreaterThan(36);

  // chairs beyond capacity are clamped
  await page.locator('#chairs-num').fill('5000');
  await page.locator('#chairs-num').dispatchEvent('change');
  d = await debug(page);
  await expect.poll(async () => (await debug(page)).stats.chairs).toBe(d.layout.capacity);
  await expect(page.locator('#chairs-num')).toHaveValue(String(d.layout.capacity));
});

test('presenter view hides the presenter and the audience readout', async ({ page }) => {
  await boot(page);
  await page.locator('[data-mode="presenter"]').click();
  await expect(page.locator('#view-label')).toHaveText('登壇者視点');
  await expect(page.locator('[data-mode="presenter"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#readout')).toBeEmpty();
  const d = await debug(page);
  expect(d.state.viewMode).toBe('presenter');
  // looking at the audience, i.e. roughly +z (yaw ≈ ±π)
  expect(Math.abs(Math.abs(d.stats.yaw) - Math.PI)).toBeLessThan(0.6);
  await page.locator('[data-mode="audience"]').click();
  await expect(page.locator('#view-label')).toContainText('聴衆視点');
});

test('eyesight blurs the view, more when zoomed in', async ({ page }) => {
  await boot(page);
  const canvas = page.locator('#view');
  await expect(canvas).toHaveAttribute('data-blur', '0.000');
  await page.locator('#acuity').fill('0.3');
  await expect(page.locator('#acuity-out')).toHaveText('0.3');
  const blur1 = Number(await canvas.getAttribute('data-blur'));
  expect(blur1).toBeGreaterThan(0);
  expect(await canvas.evaluate((el) => (el as HTMLElement).style.filter)).toContain('blur(');

  await canvas.hover();
  await page.mouse.wheel(0, -600);
  await expect.poll(async () => Number(await canvas.getAttribute('data-blur'))).toBeGreaterThan(blur1);
  expect((await debug(page)).stats.fov).toBeLessThan(55);

  // legibility gets worse with worse eyesight
  await page.locator('#acuity').fill('1');
  const good = Number(await metric(page, 'minPx'));
  await page.locator('#acuity').fill('0.2');
  const bad = Number(await metric(page, 'minPx'));
  expect(bad / good).toBeCloseTo(5, 1);
  await expect(page.locator('#metrics')).toHaveAttribute('data-verdict', 'poor');
});

test('drag and arrow keys look around; centre view resets', async ({ page }) => {
  await boot(page);
  const start = (await debug(page)).stats;
  const box = (await page.locator('#view').boundingBox())!;
  await page.mouse.move(box.x + 300, box.y + 400);
  await page.mouse.down();
  await page.mouse.move(box.x + 600, box.y + 300, { steps: 6 });
  await page.mouse.up();
  const dragged = (await debug(page)).stats;
  expect(dragged.yaw).toBeGreaterThan(start.yaw + 0.1);
  expect(dragged.pitch).toBeLessThan(start.pitch);

  await page.locator('#view').focus();
  await page.keyboard.press('ArrowRight');
  expect((await debug(page)).stats.yaw).toBeLessThan(dragged.yaw);

  await page.locator('#btn-center').click();
  const centred = (await debug(page)).stats;
  expect(centred.yaw).toBeCloseTo(start.yaw, 5);
  expect(centred.pitch).toBeCloseTo(start.pitch, 5);
});

test('loads a PDF deck and keeps it after reload', async ({ page }) => {
  await boot(page);
  await page.locator('#file-input').setInputFiles({
    name: 'talk.pdf',
    mimeType: 'application/pdf',
    buffer: makePdf(['Hello YAPC', 'Second page', 'Third page']),
  });
  await expect(page.locator('#slide-count')).toHaveText('1 / 3');
  await expect(page.locator('#slide-source')).toContainText('talk.pdf');
  await expect(page.locator('#toast')).toContainText('talk.pdf');
  await page.locator('#btn-next').click();
  await expect(page.locator('#view')).toHaveAttribute('data-slide', '2');
  const d = await debug(page);
  expect(d.slide.kind).toBe('pdf');

  await page.reload();
  await expect.poll(async () => (await debug(page)).slide.kind).toBe('pdf');
  await expect(page.locator('#slide-count')).toHaveText('1 / 3');

  await page.locator('#btn-demo').click();
  await expect(page.locator('#slide-count')).toHaveText('1 / 6');
  await page.reload();
  await boot(page);
  expect((await debug(page)).slide.kind).toBe('demo');
});

test('loads image slides in natural order', async ({ page }) => {
  await boot(page);
  await page.locator('#file-input').setInputFiles([
    { name: 'slide10.png', mimeType: 'image/png', buffer: makePng(160, 90, [0, 0, 255]) },
    { name: 'slide2.png', mimeType: 'image/png', buffer: makePng(160, 90, [0, 255, 0]) },
    { name: 'slide1.png', mimeType: 'image/png', buffer: makePng(160, 90, [255, 0, 0]) },
  ]);
  await expect(page.locator('#slide-count')).toHaveText('1 / 3');
  await expect(page.locator('#slide-source')).toContainText('slide1.png');
  expect((await debug(page)).slide.kind).toBe('images');
});

test('rejects unsupported files with a message', async ({ page }) => {
  await boot(page);
  await page.locator('#file-input').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') });
  await expect(page.locator('#toast')).toContainText('PDF か画像ファイル');
  expect((await debug(page)).slide.kind).toBe('demo');
  await expect(page.locator('#slide-count')).toHaveText('1 / 6');
});

test('accepts files dropped onto the page', async ({ page }) => {
  await boot(page);
  const png = makePng(64, 36, [10, 20, 30]).toString('base64');
  await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'dropped.png', { type: 'image/png' }));
    window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt }));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, cancelable: true }));
  }, png);
  await expect(page.locator('#slide-source')).toContainText('dropped.png');
  await expect(page.locator('#drop')).toBeHidden();
});

test('save setup persists across reloads; reset restores defaults', async ({ page }) => {
  await boot(page);
  await page.locator('button.seat[data-seat="3B"]').click();
  await page.locator('#acuity').fill('0.6');
  await page.locator('#heatmap').check();
  await page.locator('#btn-save').click();
  await expect(page.locator('#save-status')).toHaveText('保存しました');

  await page.reload();
  await boot(page);
  await expect(page.locator('#view-label')).toHaveText('聴衆視点 · 3B');
  await expect(page.locator('#acuity-out')).toHaveText('0.6');
  await expect(page.locator('#heatmap')).toBeChecked();
  expect((await debug(page)).state.acuity).toBe(0.6);

  await page.locator('#btn-reset').click();
  await expect(page.locator('#view-label')).toHaveText('聴衆視点 · 6E');
  await expect(page.locator('#acuity-out')).toHaveText('1.0');
  await page.reload();
  await boot(page);
  await expect(page.locator('#view-label')).toHaveText('聴衆視点 · 6E');
});

test('unsaved changes are not persisted', async ({ page }) => {
  await boot(page);
  await page.locator('button.seat[data-seat="2A"]').click();
  await page.reload();
  await boot(page);
  await expect(page.locator('#view-label')).toHaveText('聴衆視点 · 6E');
});

test('heatmap colours every seat by readability', async ({ page }) => {
  await boot(page);
  await page.locator('#heatmap').check();
  await expect(page.locator('#seatmap')).toHaveClass(/heat/);
  const seats = page.locator('button.seat[data-seat]');
  await expect(seats).toHaveCount(99);
  await expect(page.locator('button.seat[data-readability]')).toHaveCount(99);
  // a tiny font is unreadable from the back row; a huge one is fine from the front
  await page.locator('#font-px').fill('12');
  await page.locator('#font-px').dispatchEvent('change');
  await expect(page.locator('button.seat[data-seat="11I"]')).toHaveAttribute('data-readability', 'poor');
  await page.locator('#font-px').fill('120');
  await page.locator('#font-px').dispatchEvent('change');
  await expect(page.locator('button.seat[data-seat="1A"]')).toHaveAttribute('data-readability', 'good');
  await expect(page.locator('#legend')).toContainText('120px');
});

test('setup panel can be hidden and shown', async ({ page }) => {
  await boot(page);
  const panel = page.locator('#panel');
  await expect(panel).toBeVisible();
  await page.locator('#btn-panel').click();
  await expect(panel).toBeHidden();
  await expect(page.locator('#btn-panel')).toHaveText('設定を表示');
  await page.locator('#view').focus();
  await page.keyboard.press('h');
  await expect(panel).toBeVisible();
  await page.locator('#btn-close').click();
  await expect(panel).toBeHidden();
});

test('works on a phone-sized screen without horizontal scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await boot(page);
  await expect(page.locator('#panel')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const panel = (await page.locator('#panel').boundingBox())!;
  expect(panel.x).toBeGreaterThanOrEqual(0);
  expect(panel.x + panel.width).toBeLessThanOrEqual(375 + 0.5);
  await expect(page.locator('#slide-count')).toBeInViewport();
});
