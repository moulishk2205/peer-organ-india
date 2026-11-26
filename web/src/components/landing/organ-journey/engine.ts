/**
 * Canvas renderer for the organ journey.
 *
 * Each organ is a cut-out photograph drawn in vertical strips over a shallow cylinder, so that it
 * turns in depth (one side compresses, the other opens up, with lamp shading and a sheen that
 * travel across it). Between chapters the organ is replaced by thousands of particles that carry
 * its own pixel colours; they leave in a wave, swirl across the stage and settle into the next
 * organ, projected with exactly the same turn so the hand-over is seamless in both directions.
 */
import {
  FINALE_ORDER, HOLD, MORPHS, ORGANS, PEAK, type OrganKey, clamp01, easeInOutCubic, lerp, ramp, smooth,
} from './timeline';
import { ParticlesGL } from './particles-gl';

const SRC = 900; // sampling grid for particles (the image itself may be larger)
const R = 1.6; // cylinder radius in organ half-widths (shallow, so nothing turns away from view)
const D = 5; // perspective distance
const KC = 0.7; // share of the sideways drift cancelled while turning (keeps the organ near its spot)
const STRIPS = 72;
const THETA = 0.46; // maximum turn either way, radians (about 26 degrees)
const LIGHT: [number, number] = [-0.5, 0.866]; // lamp from the front left (x, z)
const HALF: [number, number] = [-0.259, 0.966]; // half vector between the lamp and the viewer

type Sprite = {
  key: OrganKey;
  img: HTMLImageElement;
  n: number;
  u: Float32Array;
  v: Float32Array;
  phi: Float32Array;
  col: Uint8Array; // r, g, b per point
};

export type Pose = { x: number; y: number; size: number; theta: number; roll: number; scale: number; alpha: number };

type Layout = {
  w: number;
  h: number;
  mobile: boolean;
  pose: Record<OrganKey | 'open', { x: number; y: number; size: number }>;
  finale: { key: OrganKey; x: number; y: number; size: number }[];
};

const FINALE_SCALE: Record<OrganKey, number> = { heart: 1, lungs: 1.12, liver: 1.08, kidney: 0.82 };
const ROLL_SIGN: Record<OrganKey, number> = { heart: 1, kidney: -1, liver: 1, lungs: -1 };

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function loadSprite(key: OrganKey, url: string, n: number, seed: number): Promise<Sprite> {
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = c.height = SRC;
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(img, 0, 0, SRC, SRC);
  const data = x.getImageData(0, 0, SRC, SRC).data;
  const cand: number[] = [];
  for (let y = 0; y < SRC; y += 2) for (let xx = 0; xx < SRC; xx += 2) if (data[(y * SRC + xx) * 4 + 3] > 210) cand.push(y * SRC + xx);
  const rnd = mulberry32(seed);
  for (let i = cand.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [cand[i], cand[j]] = [cand[j], cand[i]];
  }
  const u = new Float32Array(n), v = new Float32Array(n), phi = new Float32Array(n), col = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    const idx = cand[i % cand.length];
    const px = (idx % SRC) + rnd() * 2, py = Math.floor(idx / SRC) + rnd() * 2;
    u[i] = px / SRC - 0.5;
    v[i] = py / SRC - 0.5;
    phi[i] = Math.asin(Math.max(-1, Math.min(1, (u[i] * 2) / R)));
    col[i * 3] = data[idx * 4];
    col[i * 3 + 1] = data[idx * 4 + 1];
    col[i * 3 + 2] = data[idx * 4 + 2];
  }
  return { key, img, n, u, v, phi, col };
}

/** Indices sorted around the centroid (angle bucket, then radius), so matched points travel coherently. */
function angularOrder(s: Sprite, idx: number[]): number[] {
  let cu = 0, cv = 0;
  for (const i of idx) { cu += s.u[i]; cv += s.v[i]; }
  cu /= idx.length; cv /= idx.length;
  const key = new Map<number, number>();
  for (const i of idx) {
    const a = Math.atan2(s.v[i] - cv, s.u[i] - cu);
    const b = Math.floor(((a + Math.PI) / (2 * Math.PI)) * 64);
    key.set(i, b * 10 + Math.hypot(s.u[i] - cu, s.v[i] - cv));
  }
  return [...idx].sort((p, q) => key.get(p)! - key.get(q)!);
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

export class OrganEngine {
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private sprites: Partial<Record<OrganKey, Sprite>> = {};
  private pairs = new Map<string, { a: Uint16Array; b: Uint16Array }>();
  private peakGroups: { key: OrganKey; a: Uint16Array; b: Uint16Array; dir: number }[] | null = null;
  private layers: HTMLCanvasElement[] = [];
  private L!: Layout;
  private n: number;
  private rand: Float32Array;
  // per-frame particle buffers
  private px: Float32Array;
  private py: Float32Array;
  private ps: Float32Array;
  private tx: Float32Array;
  private ty: Float32Array;
  private pk: Uint16Array;
  private order: Uint16Array;
  private counts = new Uint32Array(4097);
  private styles: (string | undefined)[] = new Array(4096);
  private motes: { x: number; y: number; z: number; s: number; a: number; sp: number }[] = [];
  private readyAt: Partial<Record<OrganKey, number>> = {};
  private gl: ParticlesGL | null;
  destroyed = false;

  constructor(private canvas: HTMLCanvasElement, private glCanvas: HTMLCanvasElement | null, mobile: boolean) {
    this.ctx = canvas.getContext('2d')!;
    this.n = mobile ? 3600 : 6400;
    this.gl = glCanvas ? ParticlesGL.create(glCanvas, this.n) : null;
    const rnd = mulberry32(7);
    this.rand = new Float32Array(this.n).map(() => rnd());
    this.px = new Float32Array(this.n);
    this.py = new Float32Array(this.n);
    this.ps = new Float32Array(this.n);
    this.tx = new Float32Array(this.n);
    this.ty = new Float32Array(this.n);
    this.pk = new Uint16Array(this.n);
    this.order = new Uint16Array(this.n);
    const mr = mulberry32(11);
    for (let i = 0; i < (mobile ? 22 : 40); i++) this.motes.push({ x: mr(), y: mr(), z: 0.3 + mr() * 0.7, s: 0.6 + mr() * 1.6, a: 0.05 + mr() * 0.22, sp: 0.004 + mr() * 0.01 });
    for (let i = 0; i < 4; i++) this.layers.push(document.createElement('canvas'));
  }

  /** Loads the heart first (it is on screen at once), then the rest. */
  async load(urls: Record<OrganKey, string>) {
    const order: OrganKey[] = ['heart', 'kidney', 'liver', 'lungs'];
    for (const [i, k] of order.entries()) {
      try {
        const s = await loadSprite(k, urls[k], this.n, 101 + i * 17);
        if (this.destroyed) return;
        this.sprites[k] = s;
        this.readyAt[k] = performance.now();
      } catch {
        /* an organ that fails to load is skipped; the copy still reads */
      }
    }
    this.buildPairs();
  }

  private buildPairs() {
    for (const [a, b] of MORPHS) {
      const A = this.sprites[a], B = this.sprites[b];
      if (!A || !B) continue;
      this.pairs.set(`${a}>${b}`, { a: Uint16Array.from(angularOrder(A, range(this.n))), b: Uint16Array.from(angularOrder(B, range(this.n))) });
    }
    this.buildPeak();
  }

  /** The lungs split into four sectors; each sector streams to the organ that lies in its direction. */
  private buildPeak() {
    const lungs = this.sprites.lungs;
    if (!lungs || !this.L || FINALE_ORDER.some((k) => !this.sprites[k])) { this.peakGroups = null; return; }
    const q = this.n / 4;
    const all = angularOrder(lungs, range(this.n));
    const sectors = [0, 1, 2, 3].map((g) => all.slice(g * q, (g + 1) * q));
    const src = this.L.pose.lungs;
    const angleOf = (idx: number[]) => {
      let su = 0, sv = 0;
      for (const i of idx) { su += lungs.u[i]; sv += lungs.v[i]; }
      return Math.atan2(sv, su);
    };
    const targets = this.L.finale.map((f) => ({ ...f, ang: Math.atan2(f.y - src.y, f.x - src.x) }));
    // greedy: pair the closest sector and target directions
    const used = new Set<number>();
    const groups: { key: OrganKey; a: Uint16Array; b: Uint16Array; dir: number }[] = [];
    const cands: { s: number; t: number; d: number }[] = [];
    sectors.forEach((sec, s) => targets.forEach((t, ti) => {
      let d = Math.abs(angleOf(sec) - t.ang) % (2 * Math.PI);
      if (d > Math.PI) d = 2 * Math.PI - d;
      cands.push({ s, t: ti, d });
    }));
    cands.sort((x, y) => x.d - y.d);
    const usedT = new Set<number>();
    for (const c of cands) {
      if (used.has(c.s) || usedT.has(c.t)) continue;
      used.add(c.s); usedT.add(c.t);
      const key = targets[c.t].key;
      const B = this.sprites[key]!;
      const sub = range(this.n).filter((i) => i % 4 === c.t % 4);
      groups.push({ key, a: Uint16Array.from(angularOrder(lungs, sectors[c.s])), b: Uint16Array.from(angularOrder(B, sub).slice(0, q)), dir: c.t % 2 ? -1 : 1 });
    }
    this.peakGroups = groups;
  }

  resize(w: number, h: number) {
    const mobile = w < 820 || w / h < 0.95;
    this.dpr = Math.min(window.devicePixelRatio || 1, mobile ? 1.75 : 2);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    if (this.glCanvas) {
      this.glCanvas.width = this.canvas.width;
      this.glCanvas.height = this.canvas.height;
    }
    let pose: Layout['pose'];
    let finale: Layout['finale'];
    if (!mobile) {
      const size = Math.min(h * 0.72, w * 0.4);
      const y = h * 0.54;
      pose = {
        open: { x: w * 0.72, y, size: size * 0.94 },
        heart: { x: w * 0.69, y, size },
        kidney: { x: w * 0.31, y, size },
        liver: { x: w * 0.69, y, size },
        lungs: { x: w * 0.31, y, size },
      };
      const s4 = Math.min(w * 0.19, h * 0.33);
      finale = FINALE_ORDER.map((key, i) => ({ key, x: w * (0.2 + i * 0.2), y: h * 0.37, size: s4 * FINALE_SCALE[key] }));
    } else {
      const size = Math.min(w * 0.84, h * 0.42);
      const y = 76 + size * 0.5;
      const s0 = Math.min(w * 0.6, h * 0.3);
      pose = {
        open: { x: w * 0.5, y: 72 + s0 * 0.5, size: s0 },
        heart: { x: w * 0.5, y, size },
        kidney: { x: w * 0.5, y, size },
        liver: { x: w * 0.5, y, size },
        lungs: { x: w * 0.5, y, size },
      };
      const s4 = Math.min(w * 0.42, h * 0.2);
      finale = FINALE_ORDER.map((key, i) => ({ key, x: w * (i % 2 ? 0.72 : 0.28), y: 76 + s4 * 0.55 + Math.floor(i / 2) * s4 * 1.05, size: s4 * FINALE_SCALE[key] }));
    }
    this.L = { w, h, mobile, pose, finale };
    this.buildPeak();
    return this.L;
  }

  get layout() { return this.L; }

  /* ------------------------------------------------------------ poses */

  private alive(k: OrganKey, now: number) {
    const t = now / 1000;
    let scale = 1;
    if (k === 'heart') {
      // lub-dub, about 66 beats a minute, very small
      const ph = (t * 1.1) % 1;
      scale += 0.016 * Math.exp(-Math.pow((ph - 0.08) / 0.045, 2)) + 0.01 * Math.exp(-Math.pow((ph - 0.26) / 0.05, 2));
    }
    if (k === 'lungs') scale += 0.018 * (0.5 - 0.5 * Math.cos((t / 4.6) * 2 * Math.PI)); // a slow breath
    return { scale, sway: Math.sin(t * 0.45 + k.length) * 0.035, bob: Math.sin(t * 0.6 + k.length * 1.7) * 3 };
  }

  /** The organ's pose while it is held under the lamp at unit position u (clamped to its chapter). */
  holdPose(k: OrganKey, u: number, now: number): Pose {
    const [a, b] = HOLD[k];
    const t = clamp01((u - a) / (b - a));
    const theta = lerp(-THETA, THETA, t);
    let base = this.L.pose[k];
    if (k === 'heart') {
      const o = this.L.pose.open;
      const m = smooth(ramp(u, 0.55, 1.25));
      base = { x: lerp(o.x, base.x, m), y: lerp(o.y, base.y, m), size: lerp(o.size, base.size, m) };
    }
    const al = this.alive(k, now);
    const intro = this.readyAt[k] ? smooth((now - this.readyAt[k]!) / 1400) : 0;
    return {
      x: base.x,
      y: base.y + al.bob,
      size: base.size,
      theta: theta + al.sway,
      roll: ROLL_SIGN[k] * (theta * 0.11),
      scale: al.scale * (k === 'heart' ? lerp(0.95, 1, intro) : 1),
      alpha: k === 'heart' ? intro : 1,
    };
  }

  private finalePose(i: number, u: number, now: number): Pose {
    const f = this.L.finale[i];
    const start = [-0.4, 0.3, -0.25, 0.35][i] * THETA;
    const rest = clamp01((u - PEAK[1]) / 1.3);
    const al = this.alive(f.key, now);
    const theta = start + rest * 0.45 * THETA * (i % 2 ? -1 : 1) + al.sway;
    return { x: f.x, y: f.y + al.bob, size: f.size, theta, roll: ROLL_SIGN[f.key] * theta * 0.11, scale: al.scale, alpha: 1 };
  }

  /* ------------------------------------------------------------ drawing primitives */

  private project(s: Sprite, i: number, p: Pose, out: [number, number]) {
    const psi = s.phi[i] + p.theta;
    const half = p.size * 0.5 * p.scale;
    const xs = (R * Math.sin(psi) - KC * R * Math.sin(p.theta)) * half;
    const persp = D / (D - R * (Math.cos(psi) - 1));
    const ys = s.v[i] * 2 * half * persp;
    const cr = Math.cos(p.roll), sr = Math.sin(p.roll);
    out[0] = p.x + xs * cr - ys * sr;
    out[1] = p.y + xs * sr + ys * cr;
  }

  private contactShadow(p: Pose, alpha: number) {
    const { ctx } = this;
    const half = p.size * 0.5 * p.scale;
    const cx = p.x - KC * R * Math.sin(p.theta) * half * 0.15;
    const cy = p.y + half * 0.86;
    const rw = half * 0.78, rh = half * 0.09;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, rh / rw);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rw);
    g.addColorStop(0, `rgba(0,0,0,${0.55 * alpha})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(-rw, -rw, rw * 2, rw * 2);
    ctx.restore();
  }

  /** Draws one organ in depth: strips on a shallow cylinder, lamp shading, a moving sheen. */
  private drawOrgan(s: Sprite, p: Pose, layerIndex: number) {
    if (p.alpha <= 0.002) return;
    const { ctx, dpr } = this;
    const half = p.size * 0.5 * p.scale;
    const box = Math.ceil(half * 2.15);
    const layer = this.layers[layerIndex];
    const need = Math.ceil(box * dpr);
    if (!(need >= 2) || !this.canvas.width) return;
    if (layer.width !== need) { layer.width = need; layer.height = need; }
    const l = layer.getContext('2d')!;
    l.setTransform(1, 0, 0, 1, 0, 0);
    l.globalCompositeOperation = 'source-over';
    l.clearRect(0, 0, need, need);
    l.setTransform(dpr, 0, 0, dpr, (box * dpr) / 2, (box * dpr) / 2);
    l.imageSmoothingEnabled = true;
    l.imageSmoothingQuality = 'high';
    const th = p.theta;
    const drift = KC * R * Math.sin(th);
    const xOf = (a: number) => (R * Math.sin(Math.asin(a / R) + th) - drift) * half;
    const iw = s.img.naturalWidth || SRC;
    const sw = iw / STRIPS;
    for (let k = 0; k < STRIPS; k++) {
      const a0 = -1 + (2 * k) / STRIPS, a1 = a0 + 2 / STRIPS;
      const x0 = xOf(a0), x1 = xOf(a1);
      const pm = Math.asin((a0 + a1) / 2 / R) + th;
      const persp = D / (D - R * (Math.cos(pm) - 1));
      const hh = 2 * half * persp;
      l.drawImage(s.img, k * sw, 0, sw, iw, x0, -hh / 2, x1 - x0 + 0.75, hh);
    }
    // lamp shading and sheen, clipped to the organ
    l.globalCompositeOperation = 'source-atop';
    const left = xOf(-1), right = xOf(1);
    const shade = l.createLinearGradient(left, 0, right, 0);
    const sheen = l.createLinearGradient(left, 0, right, 0);
    for (let j = 0; j <= 10; j++) {
      const a = -1 + j / 5;
      const psi = Math.asin(a / R) + th;
      const nx = Math.sin(psi), nz = Math.cos(psi);
      const lam = Math.max(0, nx * LIGHT[0] + nz * LIGHT[1]);
      const spec = Math.pow(Math.max(0, nx * HALF[0] + nz * HALF[1]), 36);
      shade.addColorStop(j / 10, `rgba(0,0,0,${(0.42 * (1 - lam)).toFixed(3)})`);
      sheen.addColorStop(j / 10, `rgba(255,236,226,${(0.15 * spec).toFixed(3)})`);
    }
    l.fillStyle = shade;
    l.fillRect(-box / 2, -box / 2, box, box);
    l.fillStyle = sheen;
    l.fillRect(-box / 2, -box / 2, box, box);
    const vert = l.createLinearGradient(0, -half, 0, half);
    vert.addColorStop(0, 'rgba(255,240,230,0.05)');
    vert.addColorStop(0.55, 'rgba(0,0,0,0)');
    vert.addColorStop(1, 'rgba(0,0,0,0.28)');
    l.fillStyle = vert;
    l.fillRect(-box / 2, -box / 2, box, box);

    this.contactShadow(p, p.alpha);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.roll);
    ctx.globalAlpha = p.alpha;
    ctx.drawImage(layer, -box / 2, -box / 2, box, box);
    ctx.restore();
  }

  /** Particles with per-particle colour, batched by quantised colour (counting sort, no allocation). */
  private flushParticles(count: number, alpha: number) {
    if (alpha <= 0.002 || count === 0) return;
    if (this.gl && !this.gl.lost) {
      this.gl.draw(count, this.L.w, this.L.h, this.dpr, alpha);
      return;
    }
    const { ctx, counts, pk, order, px, py, ps } = this;
    counts.fill(0);
    for (let i = 0; i < count; i++) counts[pk[i] + 1]++;
    for (let k = 1; k <= 4096; k++) counts[k] += counts[k - 1];
    for (let i = 0; i < count; i++) order[counts[pk[i]]++] = i;
    ctx.save();
    // streaks: where each particle was a moment ago, added as light (gives the flight its glow)
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha * 0.32;
    ctx.lineWidth = 1.1;
    ctx.lineCap = 'round';
    let sc = -1;
    for (let j = 0; j < count; j++) {
      const i = order[j];
      const dx = px[i] - this.tx[i], dy = py[i] - this.ty[i];
      if (dx * dx + dy * dy < 4) continue;
      const key = pk[i];
      if (key !== sc) {
        if (sc !== -1) ctx.stroke();
        sc = key;
        ctx.strokeStyle = this.styles[key] ?? (this.styles[key] = `rgb(${((key >> 8) & 15) * 17},${((key >> 4) & 15) * 17},${(key & 15) * 17})`);
        ctx.beginPath();
      }
      ctx.moveTo(this.tx[i], this.ty[i]);
      ctx.lineTo(px[i], py[i]);
    }
    if (sc !== -1) ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = alpha;
    let cur = -1;
    for (let j = 0; j < count; j++) {
      const i = order[j];
      const key = pk[i];
      if (key !== cur) {
        if (cur !== -1) ctx.fill();
        cur = key;
        let st = this.styles[key];
        if (!st) st = this.styles[key] = `rgb(${((key >> 8) & 15) * 17},${((key >> 4) & 15) * 17},${(key & 15) * 17})`;
        ctx.fillStyle = st;
        ctx.beginPath();
      }
      const s = ps[i];
      ctx.rect(px[i] - s / 2, py[i] - s / 2, s, s);
    }
    if (cur !== -1) ctx.fill();
    ctx.restore();
  }

  private dotSize(size: number) {
    const area = Math.pow(size * 0.82, 2) * 0.55;
    return Math.max(1.2, Math.sqrt(area / this.n) * 0.72);
  }

  /**
   * Writes particles for one stream into the shared buffers, starting at `offset`.
   * A at poseA hands its points (in pair order) to B at poseB; t is 0..1 through the hand-over.
   */
  private stream(A: Sprite, B: Sprite, ia: Uint16Array, ib: Uint16Array, pa: Pose, pb: Pose, t: number, dir: number, offset: number) {
    const sa: [number, number] = [0, 0], sb: [number, number] = [0, 0];
    const dx = pb.x - pa.x, dy = pb.y - pa.y;
    const dist = Math.hypot(dx, dy);
    const ux = dist > 4 ? dx / dist : 0, uy = dist > 4 ? dy / dist : -1;
    const ha = pa.size * 0.5 * pa.scale;
    const dsA = this.dotSize(pa.size * pa.scale) * (this.L.mobile ? 1 : 1), dsB = this.dotSize(pb.size * pb.scale);
    const arc = (this.L.mobile ? 0.05 : 0.09) * this.L.h;
    const swirl = 1.15 * dir;
    for (let j = 0; j < ia.length; j++) {
      const i = ia[j], k = ib[j];
      this.project(A, i, pa, sa);
      this.project(B, k, pb, sb);
      const r = this.rand[(offset + j) % this.n];
      // leading edge leaves first
      const along = ((sa[0] - pa.x) * ux + (sa[1] - pa.y) * uy) / ha; // -1 .. 1
      const d = 0.26 * (1 - (along + 1) / 2) + 0.05 * r;
      const o = offset + j;
      let fr = 0, fg = 0, fb = 0;
      for (let pass = 0; pass < 2; pass++) {
        const e = easeInOutCubic(clamp01((t - (pass ? 0.025 : 0) - d) / 0.66));
        const bell = Math.sin(Math.PI * e);
        const cx = lerp(pa.x, pb.x, e), cy = lerp(pa.y, pb.y, e) - arc * bell;
        const rx = lerp(sa[0] - pa.x, sb[0] - pb.x, e), ry = lerp(sa[1] - pa.y, sb[1] - pb.y, e);
        const bloom = 1 + (0.25 + 0.5 * r) * 0.6 * bell;
        const ang = swirl * bell * (0.7 + 0.6 * r);
        const c = Math.cos(ang), s = Math.sin(ang);
        const x = cx + (rx * c - ry * s) * bloom + Math.sin(j * 12.9898 + e * 5.2) * 0.05 * ha * bell;
        const y = cy + (rx * s + ry * c) * bloom + Math.cos(j * 78.233 + e * 4.1) * 0.05 * ha * bell;
        if (pass) {
          this.tx[o] = x;
          this.ty[o] = y;
          continue;
        }
        this.px[o] = x;
        this.py[o] = y;
        this.ps[o] = lerp(dsA, dsB, e) * (1 - 0.35 * bell);
        const ca = i * 3, cb = k * 3;
        const rr = lerp(A.col[ca], B.col[cb], e), gg = lerp(A.col[ca + 1], B.col[cb + 1], e), bb = lerp(A.col[ca + 2], B.col[cb + 2], e);
        // a little lamp warmth while in flight
        fr = Math.min(255, rr + 34 * bell);
        fg = Math.min(255, gg + 16 * bell);
        fb = Math.min(255, bb + 10 * bell);
        this.pk[o] = ((fr >> 4) << 8) | ((fg >> 4) << 4) | (fb >> 4);
      }
      if (this.gl) {
        const P = this.gl.pts, S = this.gl.seg;
        const r8 = fr / 255, g8 = fg / 255, b8 = fb / 255;
        let q = o * 6;
        P[q] = this.px[o]; P[q + 1] = this.py[o]; P[q + 2] = r8; P[q + 3] = g8; P[q + 4] = b8; P[q + 5] = this.ps[o] * 1.25;
        q = o * 12;
        S[q] = this.tx[o]; S[q + 1] = this.ty[o]; S[q + 2] = r8; S[q + 3] = g8; S[q + 4] = b8; S[q + 5] = 0;
        S[q + 6] = this.px[o]; S[q + 7] = this.py[o]; S[q + 8] = r8; S[q + 9] = g8; S[q + 10] = b8; S[q + 11] = 0;
      }
    }
  }

  private drawMotes(u: number, now: number) {
    const { ctx, L } = this;
    const t = now / 1000;
    ctx.save();
    for (const m of this.motes) {
      const y = (((m.y - t * m.sp - u * 0.05 * m.z) % 1) + 1) % 1;
      const x = m.x + Math.sin(t * 0.3 + m.y * 20) * 0.01;
      ctx.globalAlpha = m.a * (0.6 + 0.4 * Math.sin(t * 0.8 + m.x * 30));
      ctx.fillStyle = '#ffe9dc';
      ctx.beginPath();
      ctx.arc(x * L.w, y * L.h, m.s * m.z, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /* ------------------------------------------------------------ frame */

  render(u: number, now: number) {
    const { ctx, dpr, L } = this;
    if (!L || this.destroyed || L.w < 2 || L.h < 2) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.gl?.clear();

    // 1. a held organ
    for (const k of ORGANS) {
      const [a, b] = HOLD[k];
      if (u >= a && u <= b && this.sprites[k]) this.drawOrgan(this.sprites[k]!, this.holdPose(k, u, now), 0);
    }

    // 2. a hand-over between two organs
    for (const [a, b, s, e, dir] of MORPHS) {
      if (u <= s || u >= e) continue;
      const t = (u - s) / (e - s);
      const A = this.sprites[a], B = this.sprites[b];
      const pa = this.holdPose(a, HOLD[a][1], now), pb = this.holdPose(b, HOLD[b][0], now);
      const pair = this.pairs.get(`${a}>${b}`);
      if (!A || !B || !pair) {
        // assets still loading: a plain cross-fade
        if (A) this.drawOrgan(A, { ...pa, alpha: 1 - smooth(t) }, 0);
        if (B) this.drawOrgan(B, { ...pb, alpha: smooth(t) }, 1);
        continue;
      }
      const outA = 1 - smooth(t / 0.1), inB = smooth((t - 0.86) / 0.14);
      if (outA > 0) this.drawOrgan(A, { ...pa, alpha: outA }, 0);
      if (inB > 0) this.drawOrgan(B, { ...pb, alpha: inB }, 1);
      this.stream(A, B, pair.a, pair.b, pa, pb, t, dir, 0);
      this.flushParticles(this.n, Math.min(smooth(t / 0.05), 1 - smooth((t - 0.93) / 0.07)));
    }

    // 3. the peak: lungs into four organs, then the four at rest
    if (u > PEAK[0]) {
      const lungs = this.sprites.lungs;
      const t = clamp01((u - PEAK[0]) / (PEAK[1] - PEAK[0]));
      const groups = this.peakGroups;
      const pa = this.holdPose('lungs', HOLD.lungs[1], now);
      if (t < 1 && lungs && groups) {
        const outA = 1 - smooth(t / 0.1);
        if (outA > 0) this.drawOrgan(lungs, { ...pa, alpha: outA }, 0);
        let off = 0;
        for (const g of groups) {
          const i = L.finale.findIndex((f) => f.key === g.key);
          this.stream(lungs, this.sprites[g.key]!, g.a, g.b, pa, this.finalePose(i, PEAK[1], now), t, g.dir, off);
          off += g.a.length;
        }
        this.flushParticles(off, Math.min(smooth(t / 0.05), 1 - smooth((t - 0.93) / 0.07)));
      }
      const inF = groups ? smooth((t - 0.86) / 0.14) : smooth(t);
      if (inF > 0) {
        L.finale.forEach((f, i) => {
          const s = this.sprites[f.key];
          if (s) this.drawOrgan(s, { ...this.finalePose(i, u, now), alpha: inF }, i);
        });
      }
    }

    this.drawMotes(u, now);
  }

  destroy() {
    this.destroyed = true;
  }
}
