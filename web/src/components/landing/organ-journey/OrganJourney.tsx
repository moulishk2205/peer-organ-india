import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle } from '@phosphor-icons/react';
import { useReducedMotion } from '../hooks';
import { OrganEngine } from './engine';
import { COPY, HOLD, ORGANS, PEAK, READ_AT, TOTAL, UNIT_VH, lerp, ramp, smooth, windowVis, type OrganKey } from './timeline';
import './organ-journey.css';
import { tr, trn, trs } from '../../../lib/i18n';

type OrganStat = { organ: string; waiting: number | string; transplanted: number | string };
type Stats = { hospitals?: number; transplants?: number; byOrgan?: OrganStat[] } | null | undefined;

const URLS: Record<OrganKey, string> = { heart: '/organs/heart.webp', kidney: '/organs/kidney.webp', liver: '/organs/liver.webp', lungs: '/organs/lungs.webp' };
/** 1600 px cut-outs (Real-ESRGAN 4x upscale of the supplied photos) for desktop and high density screens. */
const HD = Object.fromEntries(Object.entries(URLS).map(([k, v]) => [k, v.replace('/organs/', '/organs/hd/')])) as Record<OrganKey, string>;
const srcSet = (k: OrganKey) => `${URLS[k]} 900w, ${HD[k]} 1600w`;
const MOBILE_Q = '(max-width: 819px), (max-aspect-ratio: 19/20)';
const NAME: Record<OrganKey, string> = { heart: tr("Heart"), kidney: tr("Kidney"), liver: tr("Liver"), lungs: tr("Lungs") };
const n = (v: number | string | undefined) => (v === '<5' ? tr('fewer than 5') : typeof v === 'number' ? v.toLocaleString('en-IN') : v ?? '');

/** One full sentence per organ, so each can be translated with its own grammar. */
const LIVE: Record<OrganKey, (w: ReactNode, t: ReactNode) => ReactNode> = {
  heart: (w, t) => trn('On this demo network: {0} waiting for a heart, {1} transplanted.', { 0: w, 1: t }),
  kidney: (w, t) => trn('On this demo network: {0} waiting for a kidney, {1} transplanted.', { 0: w, 1: t }),
  liver: (w, t) => trn('On this demo network: {0} waiting for a liver, {1} transplanted.', { 0: w, 1: t }),
  lungs: (w, t) => trn('On this demo network: {0} waiting for lungs, {1} transplanted.', { 0: w, 1: t }),
};

function Live({ k, stats }: { k: OrganKey; stats: Stats }) {
  const row = stats?.byOrgan?.find((r) => r.organ === k.toUpperCase());
  if (!row) return null;
  return (
    <p className="oj-live caption-1">
      <span className="oj-dot" aria-hidden />
      {LIVE[k](<span className="mono">{n(row.waiting)}</span>, <span className="mono">{n(row.transplanted)}</span>)}
    </p>
  );
}

type Chapter = { k: OrganKey; title: string; body: ReactNode; side: 'lead' | 'trail' };
const CHAPTERS: Chapter[] = [
  {
    k: 'heart', side: 'lead', title: tr("Six hours."),
    body: (
      <>
        <p className="oj-body">{tr("Once a donor heart is stopped and cooled, the team has about six hours to start it again in someone else. Every unanswered call comes out of that time.")}</p>
        <p className="oj-note">{tr("Here a heart offer reaches the right surgeon with a 20 minute timer, and moves to the next patient by itself if nobody answers.")}</p>
      </>
    ),
  },
  {
    k: 'kidney', side: 'trail', title: tr("Thirty six hours, and the longest line."),
    body: (
      <>
        <p className="oj-body">{tr("A kidney keeps the longest, so it can reach the best matched patient anywhere in the state. More people wait for a kidney than for any other organ.")}</p>
        <p className="oj-note">{tr("Living donation and paired exchange run here too, with the committee approvals the law asks for.")}</p>
      </>
    ),
  },
  {
    k: 'liver', side: 'lead', title: tr("Twelve hours. Sometimes two lives."),
    body: (
      <>
        <p className="oj-body">{tr("A donor liver can be split between an adult and a child. It also grows back, which is why a living donor can give part of theirs.")}</p>
      </>
    ),
  },
  {
    k: 'lungs', side: 'trail', title: tr("Eight hours, matched by size."),
    body: <p className="oj-body">{tr("Lungs are matched to blood group and to the chest they will fill, so the right patient is often someone of a similar height.")}</p>,
  },
];

function HeroCopy({ state, stats, onFocus }: { state?: string; stats: Stats; onFocus?: () => void }) {
  return (
    <div className="hero2 oj-hero" data-ch="hero" onFocusCapture={onFocus}>
      <p className="caption-3 accent">{tr("For transplant hospitals in")}{" "}{state ? trs(state) : tr("the state")}</p>
      <h1 id="hero-title" className="oj-h1">{tr("Place every donated organ in time, without the phone chain.")}</h1>
      <p className="oj-sub">{tr("One secure network for your ICU, transplant team, HLA lab and the State authority, from the first brainstem death alert to follow up after transplant.")}</p>
      <div className="hero2-cta">
        <Link className="pbtn primary lg" to="/hospitals/apply">
          {tr("Apply to join the network")}{" "}<ArrowRight size={18} weight="bold" aria-hidden />
        </Link>
        <p className="caption-2 muted">{tr("Free to apply. Your SOTTO verifies your HFR ID and THOTA registration.")}</p>
      </div>
      <p className="caption-1 oj-proof">
        <CheckCircle size={16} weight="fill" aria-hidden className="accent" />
        {stats?.transplants != null ? (
          <span>{trn("{0} transplants coordinated across {1} hospitals in the demo network", { 0: <span className="mono">{stats.transplants}</span>, 1: <span className="mono">{stats.hospitals}</span> })}</span>
        ) : (
          <span>{tr("Aligned with THOTA 1994, NOTTO allocation policy, ABDM and the DPDP Act 2023")}</span>
        )}
      </p>
    </div>
  );
}

function FinaleCopy({ stats, onFocus }: { stats: Stats; onFocus?: () => void }) {
  return (
    <div className="oj-ch oj-finale" data-ch="finale" onFocusCapture={onFocus}>
      <h2 className="oj-h2 big">{tr("One donor. Up to eight lives.")}</h2>
      <p className="oj-body">{tr("Heart, two lungs, liver, two kidneys, pancreas and intestine. Tissue such as corneas, skin and bone can help many more.")}</p>
      <div className="oj-finale-row">
        <Link className="pbtn lg" to="/login/citizen">{tr("Pledge to donate your organs")}</Link>
        {stats?.transplants != null && <span className="caption-2 muted">{trn("{0} transplants coordinated on this demo network so far", { 0: <span className="mono">{stats.transplants}</span> })}</span>}
      </div>
    </div>
  );
}

/** Reduced motion: the same story as a calm, static sequence. */
function StillJourney({ state, stats }: { state?: string; stats: Stats }) {
  return (
    <section className="oj-still" aria-label={tr("Four organs, one donor")}>
      <div className="oj-still-hero">
        <HeroCopy state={state} stats={stats} />
        <img src={URLS.heart} srcSet={srcSet('heart')} sizes="(max-width: 819px) 260px, 420px" alt="" width={900} height={900} />
      </div>
      {CHAPTERS.map((c) => (
        <article key={c.k} className={`oj-still-ch ${c.side}`}>
          <img src={URLS[c.k]} srcSet={srcSet(c.k)} sizes="(max-width: 819px) 260px, 300px" alt="" width={900} height={900} loading="lazy" />
          <div>
            <p className="caption-3 accent">{NAME[c.k]}</p>
            <h2 className="oj-h2">{c.title}</h2>
            {c.body}
            <Live k={c.k} stats={stats} />
          </div>
        </article>
      ))}
      <div className="oj-still-finale">
        <div className="oj-still-row">{(['heart', 'lungs', 'liver', 'kidney'] as OrganKey[]).map((k) => <img key={k} src={URLS[k]} srcSet={srcSet(k)} sizes="(max-width: 819px) 45vw, 25vw" alt="" width={900} height={900} loading="lazy" />)}</div>
        <FinaleCopy stats={stats} />
      </div>
    </section>
  );
}

/**
 * The landing page opening: a pinned stage where a real heart turns under the visitor's scroll,
 * comes apart into its own cells and becomes a kidney, a liver and lungs, then all four at once.
 */
export function OrganJourney({ state, stats }: { state?: string; stats: Stats }) {
  const reduced = useReducedMotion();
  const section = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const glCanvas = useRef<HTMLCanvasElement>(null);

  const scrollToUnit = (u: number) => {
    const el = section.current, st = stage.current;
    if (!el || !st) return;
    const top = el.getBoundingClientRect().top + window.scrollY;
    const y = top + (u / TOTAL) * (el.offsetHeight - st.offsetHeight);
    if (Math.abs(window.scrollY - y) > 4) window.scrollTo({ top: y, behavior: 'auto' });
  };

  useEffect(() => {
    if (reduced) return;
    const el = section.current!, st = stage.current!, cv = canvas.current!;
    const mobileMq = window.matchMedia(MOBILE_Q);
    const engine = new OrganEngine(cv, glCanvas.current, mobileMq.matches);
    // phones draw the organ at most ~600 device pixels wide: the 900 px set is enough there
    void engine.load(mobileMq.matches ? URLS : HD);

    const q = <T extends Element>(sel: string) => Array.from(st.querySelectorAll<T>(sel));
    const chapters = q<HTMLElement>('[data-ch]');
    const words = q<HTMLElement>('[data-word]');
    const glows = q<HTMLElement>('[data-glow]');
    // write a style only when it changes, so idle frames cost no style recalculation
    const last = new WeakMap<HTMLElement, Record<string, string>>();
    const set = (node: HTMLElement, prop: 'opacity' | 'transform' | 'pointerEvents', v: string) => {
      let prev = last.get(node);
      if (!prev) last.set(node, (prev = {}));
      if (prev[prop] === v) return;
      prev[prop] = v;
      node.style[prop] = v;
    };

    let shown = 0;
    let target = 0;
    let raf = 0;
    let lastT = performance.now();
    let running = false;

    const measure = () => {
      const r = el.getBoundingClientRect();
      const span = el.offsetHeight - st.offsetHeight;
      target = span > 0 ? Math.min(1, Math.max(0, -r.top / span)) * TOTAL : 0;
    };

    const dom = (u: number) => {
      const L = engine.layout;
      if (!L) return;
      for (const c of chapters) {
        const k = c.dataset.ch as keyof typeof COPY;
        const w = COPY[k];
        const vis = windowVis(u, w);
        const leaving = u > (w[1] + w[2]) / 2;
        set(c, 'opacity', vis.toFixed(3));
        set(c, 'transform', `translate3d(0, ${((1 - vis) * (leaving ? -28 : 28)).toFixed(1)}px, 0)`);
        set(c, 'pointerEvents', vis > 0.5 ? 'auto' : 'none');
      }
      const heartMix = smooth(ramp(u, 0.55, 1.25));
      const anchor = (k: OrganKey) => k === 'heart'
        ? { x: lerp(L.pose.open.x, L.pose.heart.x, heartMix), y: lerp(L.pose.open.y, L.pose.heart.y, heartMix), size: lerp(L.pose.open.size, L.pose.heart.size, heartMix) }
        : L.pose[k];
      for (const wd of words) {
        const k = wd.dataset.word as OrganKey;
        const [a, b] = HOLD[k];
        const vis = windowVis(u, [k === 'heart' ? 0.4 : a - 0.45, k === 'heart' ? 1.1 : a + 0.25, b - 0.2, b + 0.45]);
        const p = anchor(k);
        const prog = ramp(u, a - 0.6, b + 0.6);
        let tf: string;
        if (L.mobile) {
          tf = `translate3d(${(p.x + (0.5 - prog) * L.w * 0.3).toFixed(1)}px, ${p.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
        } else if (p.x > L.w / 2) {
          // organ on the right: the word hangs from the right edge and drifts outwards, away from the copy
          tf = `translate3d(${(L.w - 24 + prog * L.w * 0.06).toFixed(1)}px, ${p.y.toFixed(1)}px, 0) translate(-100%, -50%)`;
        } else {
          tf = `translate3d(${(24 - prog * L.w * 0.06).toFixed(1)}px, ${p.y.toFixed(1)}px, 0) translate(0, -50%)`;
        }
        set(wd, 'opacity', vis.toFixed(3));
        set(wd, 'transform', tf);
      }
      for (const g of glows) {
        const k = g.dataset.glow!;
        let vis = 0, x = L.w / 2, y = L.h / 2, s = 1, size = L.pose.heart.size;
        if (k === 'finale') {
          vis = smooth(ramp(u, PEAK[0] + 0.3, PEAK[1]));
          y = L.finale[0].y;
          size = L.mobile ? L.w * 0.9 : L.w * 0.55;
        } else {
          const organ = (k.startsWith('liver') ? 'liver' : k) as OrganKey;
          const [a, b] = HOLD[organ];
          const p = anchor(organ);
          x = p.x; y = p.y; size = p.size;
          vis = windowVis(u, [organ === 'heart' ? -2 : a - 0.7, organ === 'heart' ? -1 : a + 0.05, b - 0.05, b + 0.7]);
          if (organ === 'heart') s = 1.12 - 0.24 * smooth(ramp(u, 1.0, 2.2)); // the lamp tightens
          if (k === 'liver-a' || k === 'liver-b') {
            const sep = smooth(ramp(u, COPY.liver[0], COPY.liver[1] + 0.2)) * size * 0.26;
            x += k === 'liver-a' ? -sep : sep;
            s = 0.8;
            vis *= 0.85;
          }
          if (organ === 'lungs') s = 1 + 0.04 * Math.sin(performance.now() / 730);
        }
        const d = size * 1.9;
        set(g, 'opacity', vis.toFixed(3));
        set(g, 'transform', `translate3d(${(x - d / 2).toFixed(1)}px, ${(y - d / 2).toFixed(1)}px, 0) scale(${s.toFixed(3)})`);
        if (g.dataset.size !== String(Math.round(d))) {
          g.dataset.size = String(Math.round(d));
          g.style.width = g.style.height = `${Math.round(d)}px`;
        }
      }
    };

    const frame = (now: number) => {
      raf = 0;
      if (!running) return;
      const dt = Math.min(64, now - lastT);
      lastT = now;
      measure();
      const k = 1 - Math.exp(-dt / 95);
      shown += (target - shown) * k;
      if (Math.abs(target - shown) < 0.0005) shown = target;
      engine.render(shown, now);
      dom(shown);
      raf = requestAnimationFrame(frame);
    };
    const start = () => {
      if (running) return;
      running = true;
      lastT = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      running = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };

    const fit = () => {
      if (st.clientWidth < 2 || st.clientHeight < 2) return;
      // pull the stage up under the floating nav, so the first screen is all stage
      el.style.marginTop = '0px';
      const natural = el.getBoundingClientRect().top + window.scrollY;
      el.style.marginTop = natural > 0 && natural < 160 ? `${-natural}px` : '0px';
      engine.resize(st.clientWidth, st.clientHeight);
      el.style.setProperty('--oj-unit', String(mobileMq.matches ? UNIT_VH.mobile : UNIT_VH.desktop));
      measure();
      shown = target;
      engine.render(shown, performance.now());
      dom(shown);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(st);
    const io = new IntersectionObserver(([e]) => (e.isIntersecting ? start() : stop()), { rootMargin: '100px' });
    io.observe(el);
    const onVis = () => (document.hidden ? stop() : start());
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stop();
      engine.destroy();
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [reduced]);

  if (reduced) return <StillJourney state={state} stats={stats} />;

  return (
    <section ref={section} className="oj" aria-label={tr("Four organs, one donor")} style={{ ['--oj-total' as any]: TOTAL }}>
      <div ref={stage} className="oj-stage">
        <div className="oj-glows" aria-hidden>
          {['heart', 'kidney', 'liver-a', 'liver-b', 'lungs', 'finale'].map((k) => <div key={k} className={`oj-glow g-${k}`} data-glow={k} />)}
        </div>
        <div className="oj-words" aria-hidden>
          {ORGANS.map((k) => <span key={k} className="oj-word" data-word={k}>{NAME[k]}</span>)}
        </div>
        <canvas ref={canvas} className="oj-canvas" aria-hidden />
        <canvas ref={glCanvas} className="oj-canvas oj-gl" aria-hidden />
        <div className="oj-copy">
          <HeroCopy state={state} stats={stats} onFocus={() => scrollToUnit(READ_AT.hero)} />
          {CHAPTERS.map((c) => (
            <article key={c.k} className={`oj-ch ${c.side}`} data-ch={c.k} aria-labelledby={`oj-${c.k}`} onFocusCapture={() => scrollToUnit(READ_AT[c.k])}>
              <p className="caption-3 oj-kicker">{NAME[c.k]}</p>
              <h2 id={`oj-${c.k}`} className="oj-h2">{c.title}</h2>
              {c.body}
              <Live k={c.k} stats={stats} />
            </article>
          ))}
          <FinaleCopy stats={stats} onFocus={() => scrollToUnit(READ_AT.finale)} />
        </div>
      </div>
    </section>
  );
}
