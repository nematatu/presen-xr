/** Slide sources: built-in demo deck, PDF (pdf.js) and image files. */

export interface SlideSource {
  /** Display name, e.g. file name */
  name: string;
  kind: 'demo' | 'pdf' | 'images';
  count: number;
  /** width / height of the first slide */
  aspect: number;
  render(index: number): Promise<HTMLCanvasElement>;
  dispose(): void;
}

const FONT = `"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Yu Gothic", Meiryo, system-ui, sans-serif`;
const MONO = `"SF Mono", Menlo, Consolas, "Noto Sans Mono", monospace`;

/** Natural order for "slide2.png" < "slide10.png". */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

export function isPdf(file: { name: string; type: string }): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

export function isImage(file: { name: string; type: string }): boolean {
  return file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|bmp|svg)$/i.test(file.name);
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

class LruCache<V> {
  private map = new Map<number, V>();
  constructor(
    private limit: number,
    private onEvict: (v: V) => void = () => {},
  ) {}
  get(k: number): V | undefined {
    const v = this.map.get(k);
    if (v !== undefined) {
      this.map.delete(k);
      this.map.set(k, v);
    }
    return v;
  }
  set(k: number, v: V): void {
    this.map.delete(k);
    this.map.set(k, v);
    while (this.map.size > this.limit) {
      const [oldK, oldV] = this.map.entries().next().value as [number, V];
      this.map.delete(oldK);
      this.onEvict(oldV);
    }
  }
  clear(): void {
    for (const v of this.map.values()) this.onEvict(v);
    this.map.clear();
  }
}

// ---------------------------------------------------------------- demo deck

type Draw = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;

function background(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(1, '#f3f6fb');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

function footer(ctx: CanvasRenderingContext2D, w: number, h: number, page: number, total: number) {
  ctx.fillStyle = '#94a3b8';
  ctx.font = `24px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.fillText('Presen XR demo deck', 72, h - 48);
  ctx.textAlign = 'right';
  ctx.fillText(`${page} / ${total}`, w - 72, h - 48);
  ctx.textAlign = 'left';
}

function heading(ctx: CanvasRenderingContext2D, text: string) {
  ctx.fillStyle = '#0f172a';
  ctx.font = `bold 72px ${FONT}`;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, 96, 160);
  ctx.fillStyle = '#84cc16';
  ctx.fillRect(96, 188, 120, 8);
}

const DEMO: Draw[] = [
  (ctx, w, h) => {
    background(ctx, w, h);
    const g = ctx.createRadialGradient(w * 0.8, h * 0.2, 50, w * 0.8, h * 0.2, w * 0.7);
    g.addColorStop(0, 'rgba(244, 114, 182, 0.18)');
    g.addColorStop(1, 'rgba(244, 114, 182, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'center';
    ctx.font = `bold 104px ${FONT}`;
    ctx.fillText('本番の見え方を、前もって確かめる', w / 2, h * 0.44);
    ctx.font = `40px ${FONT}`;
    ctx.fillStyle = '#475569';
    ctx.fillText('Presen XR — 会場シミュレーターのデモスライド', w / 2, h * 0.58);
    ctx.font = `32px ${FONT}`;
    ctx.fillStyle = '#64748b';
    ctx.fillText('PDF や画像をドロップすると自分のスライドに差し替わります', w / 2, h * 0.68);
    ctx.textAlign = 'left';
  },
  (ctx, w, h) => {
    background(ctx, w, h);
    heading(ctx, '文字サイズチェック（1080p 換算）');
    const sizes = [96, 72, 56, 44, 36, 32, 28, 24, 20, 16, 12];
    let y = 270;
    for (const s of sizes) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = `26px ${MONO}`;
      ctx.fillText(`${s}px`, 96, y);
      ctx.fillStyle = '#0f172a';
      ctx.font = `${s}px ${FONT}`;
      ctx.fillText('読みやすさ Readability 0123', 230, y);
      y += Math.max(s * 1.12, 40) + 6;
    }
  },
  (ctx, w, h) => {
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = `bold 64px ${FONT}`;
    ctx.fillText('コードは何pxまで読める？', 96, 150);
    const lines: Array<[string, string]> = [
      ['#c084fc', 'use strict;'],
      ['#c084fc', 'use warnings;'],
      ['#e2e8f0', ''],
      ['#60a5fa', 'sub fizzbuzz {'],
      ['#e2e8f0', '    my ($n) = @_;'],
      ['#e2e8f0', '    return "FizzBuzz" if $n % 15 == 0;'],
      ['#e2e8f0', '    return "Fizz"     if $n % 3  == 0;'],
      ['#e2e8f0', '    return "Buzz"     if $n % 5  == 0;'],
      ['#e2e8f0', '    return $n;'],
      ['#60a5fa', '}'],
      ['#e2e8f0', ''],
      ['#86efac', 'print fizzbuzz($_), "\\n" for 1..100;   # 28px'],
    ];
    ctx.font = `28px ${MONO}`;
    lines.forEach(([color, text], i) => {
      ctx.fillStyle = '#475569';
      ctx.fillText(String(i + 1).padStart(2, ' '), 96, 250 + i * 44);
      ctx.fillStyle = color;
      ctx.fillText(text, 160, 250 + i * 44);
    });
    ctx.fillStyle = '#94a3b8';
    ctx.font = `20px ${MONO}`;
    ctx.fillText('// 20px の注釈。後ろの席からは読めないことが多い', 96, h - 60);
  },
  (ctx, w, h) => {
    background(ctx, w, h);
    heading(ctx, 'グラフの軸ラベル');
    const data = [42, 65, 31, 88, 54, 73];
    const x0 = 200;
    const y0 = 900;
    const bw = 170;
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 4; i++) {
      const y = y0 - i * 150;
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x0 + data.length * (bw + 60), y);
      ctx.stroke();
      ctx.fillStyle = '#64748b';
      ctx.font = `18px ${FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(String(i * 25), x0 - 16, y + 6);
    }
    ctx.textAlign = 'center';
    data.forEach((v, i) => {
      const x = x0 + 30 + i * (bw + 60);
      const bh = v * 6;
      ctx.fillStyle = i === 3 ? '#65a30d' : '#94a3b8';
      ctx.fillRect(x, y0 - bh, bw, bh);
      ctx.fillStyle = '#0f172a';
      ctx.font = `bold 36px ${FONT}`;
      ctx.fillText(String(v), x + bw / 2, y0 - bh - 16);
      ctx.fillStyle = '#64748b';
      ctx.font = `18px ${FONT}`;
      ctx.fillText(`${2021 + i}年`, x + bw / 2, y0 + 34);
    });
    ctx.textAlign = 'left';
    ctx.fillStyle = '#334155';
    ctx.font = `28px ${FONT}`;
    ctx.fillText('↑ 数値ラベル 36px / 軸ラベル 18px', 1400, 260);
  },
  (ctx, w, h) => {
    background(ctx, w, h);
    heading(ctx, 'コントラストも大事');
    const rows: Array<[string, string]> = [
      ['#0f172a', '濃い文字はくっきり読める (#0f172a)'],
      ['#475569', 'グレーの文字はまあまあ (#475569)'],
      ['#94a3b8', '薄いグレーはプロジェクタで消えがち (#94a3b8)'],
      ['#cbd5e1', 'ほぼ見えない注釈 (#cbd5e1)'],
    ];
    rows.forEach(([c, t], i) => {
      ctx.fillStyle = c;
      ctx.font = `48px ${FONT}`;
      ctx.fillText(t, 96, 320 + i * 120);
    });
    ctx.fillStyle = '#fde047';
    ctx.fillRect(96, 820, 900, 90);
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold 48px ${FONT}`;
    ctx.fillText('黄色地に白文字は NG', 126, 882);
  },
  (ctx, w, h) => {
    background(ctx, w, h);
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'center';
    ctx.font = `bold 96px ${FONT}`;
    ctx.fillText('自分のスライドで試そう', w / 2, h * 0.38);
    ctx.font = `40px ${FONT}`;
    ctx.fillStyle = '#334155';
    const tips = [
      'PDF / 画像をこの画面にドラッグ&ドロップ',
      '座席表で席を選ぶ・視力を変える',
      'ドラッグ / 矢印キーで見回す・ホイールでズーム',
      'PageUp / PageDown（または N / P）でスライド送り',
    ];
    tips.forEach((t, i) => ctx.fillText(t, w / 2, h * 0.52 + i * 64));
    ctx.textAlign = 'left';
  },
];

export function createDemoSource(): SlideSource {
  const W = 1920;
  const H = 1080;
  const cache = new Map<number, HTMLCanvasElement>();
  return {
    name: 'デモスライド',
    kind: 'demo',
    count: DEMO.length,
    aspect: W / H,
    async render(index) {
      const i = clampIndex(index, DEMO.length);
      let c = cache.get(i);
      if (!c) {
        c = makeCanvas(W, H);
        const ctx = c.getContext('2d');
        if (!ctx) throw new Error('2D canvas is not available');
        DEMO[i](ctx, W, H);
        if (i > 0) footer(ctx, W, H, i + 1, DEMO.length);
        cache.set(i, c);
      }
      return c;
    },
    dispose() {
      cache.clear();
    },
  };
}

export function clampIndex(index: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(count - 1, Math.max(0, Math.floor(index)));
}

/** Target pixel size for rendering a page with the given aspect (w/h). */
export function renderSizeFor(aspect: number, targetHeight = 1440, maxWidth = 2880): { width: number; height: number } {
  let height = targetHeight;
  let width = Math.round(height * aspect);
  if (width > maxWidth) {
    width = maxWidth;
    height = Math.round(width / aspect);
  }
  return { width, height };
}

// ---------------------------------------------------------------- PDF

export async function createPdfSource(file: Blob & { name: string }): Promise<SlideSource> {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data });
  const doc = await loadingTask.promise;
  const first = await doc.getPage(1);
  const vp1 = first.getViewport({ scale: 1 });
  const aspect = vp1.width / vp1.height;
  const cache = new LruCache<HTMLCanvasElement>(6, (c) => {
    c.width = 0;
    c.height = 0;
  });
  const pending = new Map<number, Promise<HTMLCanvasElement>>();

  const renderPage = async (i: number): Promise<HTMLCanvasElement> => {
    const page = await doc.getPage(i + 1);
    const base = page.getViewport({ scale: 1 });
    const size = renderSizeFor(base.width / base.height);
    const viewport = page.getViewport({ scale: size.height / base.height });
    const canvas = makeCanvas(Math.round(viewport.width), Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas is not available');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    return canvas;
  };

  return {
    name: file.name,
    kind: 'pdf',
    count: doc.numPages,
    aspect,
    async render(index) {
      const i = clampIndex(index, doc.numPages);
      const hit = cache.get(i);
      if (hit) return hit;
      let p = pending.get(i);
      if (!p) {
        p = renderPage(i).then((c) => {
          cache.set(i, c);
          pending.delete(i);
          return c;
        });
        p.catch(() => pending.delete(i));
        pending.set(i, p);
      }
      return p;
    },
    dispose() {
      cache.clear();
      void loadingTask.destroy();
    },
  };
}

// ---------------------------------------------------------------- images

export async function createImageSource(files: Array<Blob & { name: string }>): Promise<SlideSource> {
  const sorted = [...files].sort((a, b) => naturalCompare(a.name, b.name));
  if (sorted.length === 0) throw new Error('画像ファイルがありません');
  const decode = async (blob: Blob): Promise<HTMLCanvasElement> => {
    const bmp = await createImageBitmap(blob);
    const c = makeCanvas(bmp.width, bmp.height);
    c.getContext('2d')?.drawImage(bmp, 0, 0);
    bmp.close();
    return c;
  };
  const first = await decode(sorted[0]);
  const cache = new LruCache<HTMLCanvasElement>(8, (c) => {
    c.width = 0;
    c.height = 0;
  });
  cache.set(0, first);
  return {
    name: sorted.length === 1 ? sorted[0].name : `${sorted[0].name} ほか ${sorted.length - 1} 枚`,
    kind: 'images',
    count: sorted.length,
    aspect: first.width / first.height,
    async render(index) {
      const i = clampIndex(index, sorted.length);
      const hit = cache.get(i);
      if (hit) return hit;
      const c = await decode(sorted[i]);
      cache.set(i, c);
      return c;
    },
    dispose() {
      cache.clear();
    },
  };
}

/** Pick the right source type for user-supplied files. */
export async function createSourceFromFiles(files: Array<File>): Promise<SlideSource> {
  const pdf = files.find(isPdf);
  if (pdf) return createPdfSource(pdf);
  const images = files.filter(isImage);
  if (images.length > 0) return createImageSource(images);
  throw new Error('PDF か画像ファイル（PNG / JPEG / WebP など）を選んでください');
}

// ---------------------------------------------------------------- persistence (IndexedDB)

const DB_NAME = 'presen-xr';
const DB_STORE = 'slides';
const DB_KEY = 'current';

interface StoredFile {
  name: string;
  type: string;
  blob: Blob;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(DB_STORE, mode);
      const req = fn(t.objectStore(DB_STORE));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  } finally {
    db.close();
  }
}

export async function persistSlideFiles(files: File[]): Promise<void> {
  const stored: StoredFile[] = files.map((f) => ({ name: f.name, type: f.type, blob: f }));
  await tx('readwrite', (s) => s.put(stored, DB_KEY));
}

export async function loadPersistedSlideFiles(): Promise<File[] | null> {
  try {
    const stored = (await tx('readonly', (s) => s.get(DB_KEY))) as StoredFile[] | undefined;
    if (!stored || stored.length === 0) return null;
    return stored.map((f) => new File([f.blob], f.name, { type: f.type }));
  } catch {
    return null;
  }
}

export async function clearPersistedSlideFiles(): Promise<void> {
  try {
    await tx('readwrite', (s) => s.delete(DB_KEY));
  } catch {
    /* ignore */
  }
}
