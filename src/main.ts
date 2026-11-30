import './style.css';
import {
  computeLayout,
  defaultSeat,
  findSeat,
  getPreset,
  PRESETS,
  sanitizeRoom,
  SEATED_EYE_HEIGHT,
  type NumericRoomKey,
  type RoomConfig,
  type Seat,
  type SeatLayout,
} from './core/layout';
import { occupiedSeatIds } from './core/occupancy';
import {
  angularWidthDeg,
  blurSigmaPx,
  classifyReadability,
  distance,
  elevationDeg,
  horizontalOffAxisDeg,
  minLegibleFontPx,
  pxToPowerPointPt,
  type Readability,
  type SlideAlign,
  type Vec3,
} from './core/optics';
import {
  clearState,
  defaultState,
  loadState,
  safeLocalStorage,
  saveState,
  type AppState,
  type ViewMode,
} from './core/state';
import { dragToDelta, FOV_RANGE } from './scene/camera';
import { World } from './scene/world';
import {
  clampIndex,
  clearPersistedSlideFiles,
  createDemoSource,
  createSourceFromFiles,
  loadPersistedSlideFiles,
  persistSlideFiles,
  type SlideSource,
} from './slides';

const AUDIENCE_SEED = 20261128;

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`missing element ${sel}`);
  return el;
};

const ui = {
  canvas: $<HTMLCanvasElement>('#view'),
  viewLabel: $('#view-label'),
  readout: $('#readout'),
  slideCount: $('#slide-count'),
  prev: $<HTMLButtonElement>('#btn-prev'),
  next: $<HTMLButtonElement>('#btn-next'),
  center: $<HTMLButtonElement>('#btn-center'),
  fullscreen: $<HTMLButtonElement>('#btn-fullscreen'),
  panelToggle: $<HTMLButtonElement>('#btn-panel'),
  close: $<HTMLButtonElement>('#btn-close'),
  save: $<HTMLButtonElement>('#btn-save'),
  reset: $<HTMLButtonElement>('#btn-reset'),
  saveStatus: $('#save-status'),
  fileInput: $<HTMLInputElement>('#file-input'),
  demo: $<HTMLButtonElement>('#btn-demo'),
  slideSource: $('#slide-source'),
  slideAlign: $<HTMLSelectElement>('#slide-align'),
  preset: $<HTMLSelectElement>('#preset'),
  presetDesc: $('#preset-desc'),
  layout: $<HTMLSelectElement>('#layout'),
  roomInputs: Array.from(document.querySelectorAll<HTMLInputElement>('[data-room]')),
  chairs: $<HTMLInputElement>('#chairs'),
  chairsNum: $<HTMLInputElement>('#chairs-num'),
  capacityNote: $('#capacity-note'),
  audience: $<HTMLInputElement>('#audience'),
  audienceOut: $('#audience-out'),
  modeButtons: Array.from(document.querySelectorAll<HTMLButtonElement>('[data-mode]')),
  acuity: $<HTMLInputElement>('#acuity'),
  acuityOut: $('#acuity-out'),
  fontPx: $<HTMLInputElement>('#font-px'),
  metrics: $('#metrics'),
  seatOut: $('#seat-out'),
  heatmap: $<HTMLInputElement>('#heatmap'),
  seatmap: $('#seatmap'),
  legend: $('#legend'),
  drop: $('#drop'),
  toast: $('#toast'),
  webglError: $('#webgl-error'),
};

const storage = safeLocalStorage();
let state: AppState = loadState(storage);
let layout: SeatLayout = computeLayout(state.room);
let source: SlideSource = createDemoSource();
let slideIndex = 0;
let slideToken = 0;
let world: World;

try {
  world = new World(ui.canvas);
} catch (err) {
  console.error(err);
  ui.webglError.hidden = false;
  throw err;
}

// ------------------------------------------------------------------ helpers

function currentSeat(): Seat | undefined {
  return findSeat(layout, state.seatId);
}

function eyeForSeat(seat: Seat): Vec3 {
  return { x: seat.x, y: SEATED_EYE_HEIGHT, z: seat.z - 0.02 };
}

function legibilityFor(eye: Vec3): number {
  return minLegibleFontPx({
    eye,
    point: world.slideCentre(),
    slideHeightM: world.slideHeight(),
    acuity: state.acuity,
  });
}

function readabilityLabel(r: Readability): string {
  return r === 'good' ? '余裕で読める' : r === 'ok' ? 'ギリギリ読める' : '読みにくい';
}

let toastTimer = 0;
function toast(message: string, ms = 3200) {
  ui.toast.textContent = message;
  ui.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (ui.toast.hidden = true), ms);
}

function fmt(n: number, digits = 1): string {
  return Number.isFinite(n) ? n.toFixed(digits) : '—';
}

// ------------------------------------------------------------------ apply state

function ensureSeat() {
  if (!currentSeat()) state.seatId = defaultSeat(layout)?.id ?? null;
}

function applyRoom() {
  layout = computeLayout(state.room);
  ensureSeat();
  world.setRoom(state.room, layout);
  syncRoomInputs();
  applyPeople();
  applyView(true);
  renderSeatmap();
}

function applyPeople() {
  const exclude = state.viewMode === 'audience' ? state.seatId : null;
  const occupied = occupiedSeatIds(
    layout.seats.map((s) => s.id),
    state.audience,
    AUDIENCE_SEED,
    exclude,
  );
  world.setPeople(layout.seats, occupied);
  return occupied;
}

function applyView(recentre: boolean) {
  const presenter = state.viewMode === 'presenter';
  world.setPresenterVisible(!presenter);
  if (presenter) {
    const spot = world.presenterSpot();
    world.setEye(spot.eye);
    if (recentre) {
      world.lookAt({ x: 0, y: 1.0, z: Math.min(state.room.depth * 0.5, layout.frontGap + layout.rows * layout.rowPitch * 0.5) });
    }
    ui.viewLabel.textContent = '登壇者視点';
  } else {
    const seat = currentSeat();
    if (seat) {
      world.setEye(eyeForSeat(seat));
      ui.viewLabel.textContent = `聴衆視点 · ${seat.id}`;
    } else {
      world.setEye({ x: 0, y: SEATED_EYE_HEIGHT, z: state.room.depth - 1 });
      ui.viewLabel.textContent = '聴衆視点 · 席なし';
    }
    if (recentre) {
      world.setFov(FOV_RANGE.default);
      world.lookAt(world.slideCentre());
    }
  }
  ui.seatOut.textContent = currentSeat()?.id ?? '—';
  ui.modeButtons.forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === state.viewMode)));
  updateMetrics();
}

function updateBlur() {
  const sigma = blurSigmaPx(state.acuity, world.fov, world.viewportHeight);
  ui.canvas.style.filter = sigma > 0.05 ? `blur(${sigma.toFixed(2)}px)` : '';
  ui.canvas.dataset.blur = sigma.toFixed(3);
}

function updateMetrics() {
  updateBlur();
  const seat = currentSeat();
  const presenter = state.viewMode === 'presenter';
  const eye: Vec3 = presenter ? world.presenterSpot().eye : seat ? eyeForSeat(seat) : { x: 0, y: 1.2, z: 5 };
  const centre = world.slideCentre();
  const dist = distance(eye, centre);
  const minPx = legibilityFor(eye);
  const verdict = classifyReadability(minPx, state.fontPx);
  const rows: Array<[string, string, string?]> = [
    ['スライドまでの距離', `${fmt(dist)} m`],
    ['スライドの見かけの幅', `${fmt(angularWidthDeg(eye, centre, world.slideWidth()))}°`],
    ['正面からのずれ', `${fmt(horizontalOffAxisDeg(eye, centre), 0)}°`],
    ['見上げ角', `${fmt(elevationDeg(eye, centre), 0)}°`],
    ['読める最小文字', `${fmt(minPx, 0)} px（${fmt(pxToPowerPointPt(minPx), 0)} pt）`],
    [`本文 ${state.fontPx}px は`, readabilityLabel(verdict), verdict],
  ];
  ui.metrics.replaceChildren(
    ...rows.flatMap(([k, v, cls]) => {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      if (cls) dd.className = cls;
      return [dt, dd];
    }),
  );
  ui.metrics.dataset.minPx = fmt(minPx, 2);
  ui.metrics.dataset.verdict = verdict;

  if (presenter) {
    ui.readout.innerHTML = '';
  } else {
    ui.readout.innerHTML =
      `距離 ${fmt(dist)} m · 視力 ${state.acuity.toFixed(1)}<br>` +
      `読める最小文字 ≈ <b>${fmt(minPx, 0)}px</b>（1080p）<br>` +
      `本文 ${state.fontPx}px → <b class="${verdict}">${readabilityLabel(verdict)}</b>`;
  }
  if (state.heatmap) paintHeatmap();
}

// ------------------------------------------------------------------ seat map

function renderSeatmap() {
  const map = ui.seatmap;
  map.replaceChildren();
  const label = document.createElement('div');
  label.className = 'screen-label';
  label.textContent = 'SCREEN';
  map.append(label);

  const blocks = Math.max(1, Math.round(state.room.blocks));
  const perBlock = Math.max(1, Math.round(state.room.seatsPerBlock));
  const perRow = blocks * perBlock;
  const avail = 280 - (blocks - 1) * 8;
  const size = Math.max(6, Math.min(18, Math.floor((avail - (perRow - 1) * 3) / perRow)));
  map.style.setProperty('--seat', `${size}px`);

  const byId = new Map(layout.seats.map((s) => [s.id, s]));
  const occupied = occupiedSeatIds(
    layout.seats.map((s) => s.id),
    state.audience,
    AUDIENCE_SEED,
    state.viewMode === 'audience' ? state.seatId : null,
  );
  const frag = document.createDocumentFragment();
  for (let r = 1; r <= layout.rows; r++) {
    const row = document.createElement('div');
    row.className = 'row';
    row.setAttribute('role', 'row');
    for (let c = 0; c < perRow; c++) {
      if (c > 0 && c % perBlock === 0) {
        const aisle = document.createElement('span');
        aisle.className = 'aisle';
        row.append(aisle);
      }
      const seat = layout.seats.find((s) => s.row === r && s.col === c);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'seat';
      if (!seat || !byId.has(seat.id)) {
        b.classList.add('empty-slot');
        b.tabIndex = -1;
        b.setAttribute('aria-hidden', 'true');
      } else {
        b.dataset.seat = seat.id;
        b.title = seat.id;
        b.setAttribute('aria-label', `座席 ${seat.id}`);
        if (occupied.has(seat.id)) b.classList.add('taken');
        if (seat.id === state.seatId) {
          b.classList.add('mine');
          b.setAttribute('aria-current', 'true');
        }
      }
      row.append(b);
    }
    frag.append(row);
  }
  map.append(frag);
  map.classList.toggle('heat', state.heatmap);
  if (state.heatmap) paintHeatmap();
  ui.legend.innerHTML = state.heatmap
    ? `<span><i style="background:#22c55e"></i>余裕</span><span><i style="background:#eab308"></i>ギリギリ</span><span><i style="background:#e11d48"></i>読みにくい</span><span class="muted">（本文 ${state.fontPx}px 基準）</span>`
    : `<span><i style="background:#64748b"></i>空席</span><span><i style="background:#334155"></i>着席済み</span><span><i style="background:var(--accent)"></i>あなた</span>`;
}

function paintHeatmap() {
  const byId = new Map(layout.seats.map((s) => [s.id, s]));
  ui.seatmap.querySelectorAll<HTMLButtonElement>('button.seat[data-seat]').forEach((b) => {
    const seat = byId.get(b.dataset.seat!);
    if (!seat) return;
    const r = classifyReadability(legibilityFor(eyeForSeat(seat)), state.fontPx);
    b.classList.remove('good', 'ok', 'poor');
    b.classList.add(r);
    b.dataset.readability = r;
  });
}

ui.seatmap.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button.seat[data-seat]');
  if (!b) return;
  selectSeat(b.dataset.seat!);
});

function selectSeat(id: string) {
  if (!findSeat(layout, id)) return;
  state.seatId = id;
  if (state.viewMode !== 'audience') state.viewMode = 'audience';
  applyPeople();
  applyView(true);
  renderSeatmap();
}

// ------------------------------------------------------------------ slides

function updateSlideNav() {
  ui.slideCount.textContent = `${slideIndex + 1} / ${source.count}`;
  ui.prev.disabled = slideIndex <= 0;
  ui.next.disabled = slideIndex >= source.count - 1;
  ui.slideSource.textContent = `${source.name}（${source.count} 枚）`;
}

async function showSlide(index: number) {
  slideIndex = clampIndex(index, source.count);
  updateSlideNav();
  const token = ++slideToken;
  const src = source;
  try {
    const canvas = await src.render(slideIndex);
    if (token !== slideToken || src !== source) return;
    world.setSlide(canvas, canvas.width / canvas.height, state.slideAlign);
    ui.canvas.dataset.slide = String(slideIndex + 1);
    updateMetrics();
    if (slideIndex + 1 < src.count) void src.render(slideIndex + 1).catch(() => {});
  } catch (err) {
    console.error(err);
    toast(`スライド ${slideIndex + 1} を描画できませんでした`);
  }
}

async function useSource(next: SlideSource) {
  source.dispose();
  source = next;
  await showSlide(0);
}

async function loadFiles(files: File[]) {
  if (files.length === 0) return;
  try {
    ui.slideSource.textContent = '読み込み中…';
    const next = await createSourceFromFiles(files);
    await useSource(next);
    toast(`${next.name} を読み込みました（${next.count} 枚）`);
    persistSlideFiles(files).catch(() => {});
  } catch (err) {
    console.error(err);
    updateSlideNav();
    toast(err instanceof Error ? err.message : 'ファイルを読み込めませんでした', 5000);
  }
}

ui.prev.addEventListener('click', () => void showSlide(slideIndex - 1));
ui.next.addEventListener('click', () => void showSlide(slideIndex + 1));
ui.fileInput.addEventListener('change', () => {
  void loadFiles(Array.from(ui.fileInput.files ?? []));
  ui.fileInput.value = '';
});
ui.demo.addEventListener('click', () => {
  void clearPersistedSlideFiles();
  void useSource(createDemoSource());
});
ui.slideAlign.addEventListener('change', () => {
  state.slideAlign = ui.slideAlign.value as SlideAlign;
  world.setSlideAlign(state.slideAlign);
  updateMetrics();
});

// drag & drop anywhere
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  dragDepth++;
  ui.drop.hidden = false;
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) ui.drop.hidden = true;
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  ui.drop.hidden = true;
  void loadFiles(Array.from(e.dataTransfer?.files ?? []));
});

// ------------------------------------------------------------------ room controls

function fillPresetOptions() {
  const opts = PRESETS.map((p) => new Option(p.name, p.id));
  opts.push(new Option('カスタム', 'custom'));
  ui.preset.replaceChildren(...opts);
}

function syncRoomInputs() {
  ui.preset.value = state.presetId;
  ui.presetDesc.textContent =
    getPreset(state.presetId)?.description ?? '寸法を自由に変更したカスタム会場です。';
  ui.layout.value = state.room.layout;
  for (const input of ui.roomInputs) {
    const key = input.dataset.room as NumericRoomKey;
    input.value = String(+state.room[key].toFixed(2));
  }
  ui.chairs.max = String(layout.capacity);
  ui.chairsNum.max = String(layout.capacity);
  const placed = layout.seats.length;
  ui.chairs.value = String(placed);
  ui.chairsNum.value = String(placed);
  const notes = [`最大 ${layout.capacity} 席（${layout.rows} 列 × ${layout.seatsPerRow} 席）`];
  if (state.room.chairs > layout.capacity) notes.push('指定数が入りきらないため最大数に調整しました');
  if (!layout.fits) notes.push('⚠ 幅が足りず席が詰まっています');
  ui.capacityNote.textContent = notes.join(' · ');
  ui.capacityNote.classList.toggle('warn', !layout.fits || state.room.chairs > layout.capacity);
}

function updateRoom(patch: Partial<RoomConfig>) {
  state.room = sanitizeRoom({ ...state.room, ...patch }, state.room);
  state.presetId = 'custom';
  applyRoom();
}

ui.preset.addEventListener('change', () => {
  const preset = getPreset(ui.preset.value);
  if (!preset) return;
  state.presetId = preset.id;
  state.room = sanitizeRoom(preset.room, preset.room);
  state.seatId = null;
  applyRoom();
});
ui.layout.addEventListener('change', () => updateRoom({ layout: ui.layout.value as RoomConfig['layout'] }));
for (const input of ui.roomInputs) {
  input.addEventListener('change', () => {
    const v = parseFloat(input.value);
    if (!Number.isFinite(v)) return syncRoomInputs();
    updateRoom({ [input.dataset.room as NumericRoomKey]: v } as Partial<RoomConfig>);
  });
}

function setChairs(n: number, rebuild: boolean) {
  const v = Math.max(0, Math.min(layout.capacity, Math.round(n)));
  ui.chairs.value = String(v);
  ui.chairsNum.value = String(v);
  if (rebuild) {
    state.room = { ...state.room, chairs: v };
    if (getPreset(state.presetId) && getPreset(state.presetId)!.room.chairs !== v) state.presetId = 'custom';
    applyRoom();
  }
}
ui.chairs.addEventListener('input', () => setChairs(+ui.chairs.value, false));
ui.chairs.addEventListener('change', () => setChairs(+ui.chairs.value, true));
ui.chairsNum.addEventListener('change', () => setChairs(+ui.chairsNum.value, true));

let audienceRaf = 0;
ui.audience.addEventListener('input', () => {
  state.audience = +ui.audience.value / 100;
  ui.audienceOut.textContent = `${ui.audience.value}%`;
  cancelAnimationFrame(audienceRaf);
  audienceRaf = requestAnimationFrame(() => {
    applyPeople();
    renderSeatmap();
  });
});

// ------------------------------------------------------------------ view controls

ui.modeButtons.forEach((b) =>
  b.addEventListener('click', () => {
    state.viewMode = b.dataset.mode as ViewMode;
    applyPeople();
    applyView(true);
    renderSeatmap();
  }),
);

ui.acuity.addEventListener('input', () => {
  state.acuity = Math.round(+ui.acuity.value * 10) / 10;
  ui.acuityOut.textContent = state.acuity.toFixed(1);
  updateMetrics();
});

ui.fontPx.addEventListener('change', () => {
  const v = Math.round(+ui.fontPx.value);
  if (Number.isFinite(v) && v >= 8 && v <= 200) state.fontPx = v;
  ui.fontPx.value = String(state.fontPx);
  updateMetrics();
  renderSeatmap();
});

ui.heatmap.addEventListener('change', () => {
  state.heatmap = ui.heatmap.checked;
  renderSeatmap();
});

function setPanel(open: boolean) {
  state.panelOpen = open;
  document.body.classList.toggle('panel-open', open);
  ui.panelToggle.textContent = open ? '設定を隠す' : '設定を表示';
  ui.panelToggle.setAttribute('aria-expanded', String(open));
  requestAnimationFrame(() => world.resize());
}
ui.panelToggle.addEventListener('click', () => setPanel(!state.panelOpen));
ui.close.addEventListener('click', () => setPanel(false));

ui.center.addEventListener('click', () => {
  applyView(true);
  ui.canvas.focus();
});

function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen?.().catch(() => toast('全画面表示にできませんでした'));
}
ui.fullscreen.addEventListener('click', toggleFullscreen);
document.addEventListener('fullscreenchange', () => {
  ui.fullscreen.textContent = document.fullscreenElement ? '全画面を終了' : '全画面';
  world.resize();
});

ui.save.addEventListener('click', () => {
  const ok = saveState(storage, state);
  ui.saveStatus.textContent = ok ? '保存しました' : '保存できませんでした';
  setTimeout(() => (ui.saveStatus.textContent = ''), 2500);
});

ui.reset.addEventListener('click', () => {
  clearState(storage);
  void clearPersistedSlideFiles();
  state = defaultState();
  syncControls();
  setPanel(true);
  applyRoom();
  void useSource(createDemoSource());
  toast('初期状態に戻しました');
});

// pointer look-around (+ pinch zoom)
const pointers = new Map<number, { x: number; y: number }>();
let pinchDist = 0;
ui.canvas.addEventListener('pointerdown', (e) => {
  ui.canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  ui.canvas.classList.add('dragging');
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
  }
});
ui.canvas.addEventListener('pointermove', (e) => {
  const prev = pointers.get(e.pointerId);
  if (!prev) return;
  const cur = { x: e.clientX, y: e.clientY };
  pointers.set(e.pointerId, cur);
  if (pointers.size === 1) {
    const d = dragToDelta(cur.x - prev.x, cur.y - prev.y, world.fov, world.viewportHeight);
    world.rotate(d.dYaw, d.dPitch);
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinchDist > 0) {
      world.setFov(world.fov * (pinchDist / dist));
      updateBlur();
    }
    pinchDist = dist;
  }
});
const endPointer = (e: PointerEvent) => {
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinchDist = 0;
  if (pointers.size === 0) ui.canvas.classList.remove('dragging');
};
ui.canvas.addEventListener('pointerup', endPointer);
ui.canvas.addEventListener('pointercancel', endPointer);
ui.canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    world.setFov(world.fov * Math.exp(e.deltaY * 0.0012));
    updateBlur();
  },
  { passive: false },
);

window.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  if (t.closest('input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
  const step = 0.06;
  switch (e.key) {
    case 'ArrowLeft':
      world.rotate(step, 0);
      break;
    case 'ArrowRight':
      world.rotate(-step, 0);
      break;
    case 'ArrowUp':
      world.rotate(0, step);
      break;
    case 'ArrowDown':
      world.rotate(0, -step);
      break;
    case 'PageDown':
    case 'n':
    case 'N':
      void showSlide(slideIndex + 1);
      break;
    case 'PageUp':
    case 'p':
    case 'P':
      void showSlide(slideIndex - 1);
      break;
    case 'Home':
      void showSlide(0);
      break;
    case 'End':
      void showSlide(source.count - 1);
      break;
    case 'c':
    case 'C':
      applyView(true);
      break;
    case 'f':
    case 'F':
      toggleFullscreen();
      break;
    case 'h':
    case 'H':
      setPanel(!state.panelOpen);
      break;
    case '+':
    case '=':
      world.setFov(world.fov / 1.15);
      updateBlur();
      break;
    case '-':
      world.setFov(world.fov * 1.15);
      updateBlur();
      break;
    default:
      return;
  }
  e.preventDefault();
});

window.addEventListener('resize', () => {
  world.resize();
  updateBlur();
});

// ------------------------------------------------------------------ boot

function syncControls() {
  ui.slideAlign.value = state.slideAlign;
  ui.audience.value = String(Math.round(state.audience * 100));
  ui.audienceOut.textContent = `${ui.audience.value}%`;
  ui.acuity.value = String(state.acuity);
  ui.acuityOut.textContent = state.acuity.toFixed(1);
  ui.fontPx.value = String(state.fontPx);
  ui.heatmap.checked = state.heatmap;
}

fillPresetOptions();
syncControls();
setPanel(state.panelOpen);
applyRoom();
void showSlide(0);
void loadPersistedSlideFiles().then(async (files) => {
  if (!files) return;
  try {
    await useSource(await createSourceFromFiles(files));
  } catch {
    void clearPersistedSlideFiles();
  }
});

declare global {
  interface Window {
    __presenxr?: unknown;
  }
}

/** Small read-only debugging surface (also used by end-to-end tests). */
window.__presenxr = {
  get state() {
    return structuredClone(state);
  },
  get stats() {
    return { ...world.stats, frames: world.frames, fov: world.fov, yaw: world.yaw, pitch: world.pitch };
  },
  get slide() {
    return { index: slideIndex, count: source.count, name: source.name, kind: source.kind };
  },
  get layout() {
    return { rows: layout.rows, capacity: layout.capacity, seats: layout.seats.length };
  },
  sample: (size?: number) => world.sampleCentre(size),
  lookAtSlide: () => world.lookAt(world.slideCentre()),
};
