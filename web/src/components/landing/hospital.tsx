import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useInView, useReducedMotion } from './hooks';
import { OrganIcon, ViabilityRing } from '../brand';
import { tr } from '../../lib/i18n';

/** Section reveal (skill B7): rise 32px and fade in over 700ms on the base curve, once. */
export function Reveal({ children, as: Tag = 'div', className = '', id }: { children: ReactNode; as?: 'div' | 'section' | 'article' | 'li'; className?: string; id?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useInView(ref, { once: true, threshold: 0.12 });
  return (
    <Tag ref={ref as never} id={id} className={`reveal ${seen ? 'in' : ''} ${className}`}>
      {children}
    </Tag>
  );
}

/** Live ECG trace drawn like a bedside monitor. Pauses when off screen; static under reduced motion. */
function MonitorTrace() {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduce = useReducedMotion();
  useEffect(() => {
    const c = ref.current!;
    const ctx = c.getContext('2d')!;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let W = 0, H = 0, x = 0, raf = 0, visible = true;
    const resize = () => {
      W = c.width = c.offsetWidth * dpr;
      H = c.height = c.offsetHeight * dpr;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
    };
    resize();
    const period = 150 * dpr;
    const yAt = (px: number) => {
      const p = (px % period) / period;
      const mid = H * 0.62, a = H * 0.5;
      if (p > 0.30 && p < 0.36) return mid - a * 0.12 * Math.sin(((p - 0.30) / 0.06) * Math.PI);
      if (p > 0.40 && p < 0.42) return mid + a * 0.15 * ((p - 0.40) / 0.02);
      if (p >= 0.42 && p < 0.45) return mid + a * 0.15 - a * 1.05 * ((p - 0.42) / 0.03);
      if (p >= 0.45 && p < 0.48) return mid - a * 0.9 + a * 1.1 * ((p - 0.45) / 0.03);
      if (p >= 0.48 && p < 0.50) return mid + a * 0.2 - a * 0.2 * ((p - 0.48) / 0.02);
      if (p > 0.58 && p < 0.70) return mid - a * 0.22 * Math.sin(((p - 0.58) / 0.12) * Math.PI);
      return mid;
    };
    const drawAll = () => {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = '#19c3a3';
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      for (let i = 0; i < W; i += 2) i === 0 ? ctx.moveTo(i, yAt(i)) : ctx.lineTo(i, yAt(i));
      ctx.stroke();
    };
    if (reduce) {
      drawAll();
      return;
    }
    let prevY = yAt(0);
    const step = () => {
      if (visible && !document.hidden) {
        for (let k = 0; k < 3; k++) {
          const nx = (x + 2 * dpr) % W;
          ctx.fillStyle = '#000';
          ctx.fillRect(nx, 0, 14 * dpr, H); // sweep gap, like a bedside monitor
          const y = yAt(x + 2 * dpr);
          ctx.strokeStyle = '#19c3a3';
          ctx.lineWidth = 2 * dpr;
          if (nx > x) {
            ctx.beginPath();
            ctx.moveTo(x, prevY);
            ctx.lineTo(nx, y);
            ctx.stroke();
          }
          prevY = y;
          x = nx;
        }
      }
      raf = requestAnimationFrame(step);
    };
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
    io.observe(c);
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
    };
  }, [reduce]);
  return <canvas ref={ref} className="monitor-trace" aria-hidden />;
}

/** Hero product view: an organ offer as a coordinator sees it (illustrative data). */
export function OfferMonitor() {
  const reduce = useReducedMotion();
  const [secs, setSecs] = useState(41 * 60 + 12);
  useEffect(() => {
    if (reduce) return;
    const i = setInterval(() => setSecs((s) => (s > 0 ? s - 1 : 45 * 60)), 1000);
    return () => clearInterval(i);
  }, [reduce]);
  const mm = String(Math.floor(secs / 60)).padStart(2, '0');
  const ss = String(secs % 60).padStart(2, '0');
  const rows: [string, string][] = [[tr("Waiting time on dialysis"), '20.2'], [tr("HLA match (A B DR)"), '7.5'], ['ABO identical', '2.0'], [tr("Same district"), '1.5'], [tr("AI graft survival, capped"), '4.1']];
  return (
    <figure className="monitor" aria-label={tr("Product view of an organ offer, illustrative data")}>
      <div className="monitor-bar">
        <span className="monitor-live"><span className="dot" aria-hidden />{tr("Offer received")}</span>
        <span className="mono caption-4">{tr("TN-DC-2026-000193")}</span>
      </div>
      <div className="monitor-grid">
        <div className="monitor-cell main">
          <div className="row-gap">
            <OrganIcon organ="KIDNEY" size={24} />
            <div>
              <div className="title-2">{tr("Kidney, left · B positive")}</div>
              <div className="caption-5 muted">{tr("Donor 34 years · virology negative · creatinine 1.0")}</div>
            </div>
          </div>
          <MonitorTrace />
        </div>
        <div className="monitor-cell">
          <div className="caption-3 muted">{tr("Respond within")}</div>
          <div className="readout mono">{mm}:{ss}</div>
          <div className="caption-5 muted">{tr("then it moves to the next patient")}</div>
        </div>
        <div className="monitor-cell ring">
          <ViabilityRing hoursLeft={31.4} maxHours={36} size={88} />
          <div className="caption-5 muted">{tr("viability left")}</div>
        </div>
      </div>
      <div className="monitor-rank">
        <div className="row-between">
          <span className="title-4">{tr("Why your patient is ranked first")}</span>
          <span className="mono body-4 accent">{tr("35.3 pts")}</span>
        </div>
        {rows.map(([k, v]) => (
          <div key={k} className="rank-row">
            <span className="caption-2 muted">{k}</span>
            <span className="rank-bar"><span style={{ transform: `scaleX(${Number(v) / 20.2})` }} /></span>
            <span className="mono caption-4">{v}</span>
          </div>
        ))}
      </div>
      <div className="monitor-actions">
        <span className="fake-btn primary">{tr("Accept offer")}</span>
        <span className="fake-btn">{tr("Decline with reason")}</span>
      </div>
      <figcaption className="caption-5 muted">{tr("Product view with illustrative data")}</figcaption>
    </figure>
  );
}

/** Mandatory tagline reveal (skill B11): each word moves from muted to full colour as it crosses a trigger line. */
export function TaglineReveal({ lines }: { lines: string[] }) {
  const ref = useRef<HTMLHeadingElement>(null);
  const reduce = useReducedMotion();
  const [lit, setLit] = useState(0);
  const words = lines.flatMap((l, li) => l.split(' ').map((w, wi) => ({ w, br: wi === 0 && li > 0 })));
  useEffect(() => {
    if (reduce) {
      setLit(words.length);
      return;
    }
    let ticking = false;
    const update = () => {
      ticking = false;
      const el = ref.current;
      if (!el) return;
      const spans = el.querySelectorAll('span[data-w]');
      const trigger = window.innerHeight * 0.62;
      let n = 0;
      spans.forEach((s) => {
        if ((s as HTMLElement).getBoundingClientRect().top < trigger) n++;
      });
      setLit((prev) => Math.max(prev, n)); // reveal once, never replay
    };
    const onScroll = () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(update);
      }
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [reduce, words.length]);
  return (
    <h2 ref={ref} className="heading-2 tagline" aria-label={lines.join(' ')}>
      {words.map((x, i) => (
        <span key={i} aria-hidden>
          {x.br && <br />}
          <span data-w className={`tw ${i < lit ? 'on' : ''}`}>{x.w}</span>{' '}
        </span>
      ))}
    </h2>
  );
}

export function Faq({ items }: { items: [string, string][] }) {
  return (
    <div className="faq">
      {items.map(([q, a]) => (
        <details key={q} className="faq-item">
          <summary>
            <span className="title-3">{q}</span>
            <span className="faq-icon" aria-hidden />
          </summary>
          <p className="body-3 muted">{a}</p>
        </details>
      ))}
    </div>
  );
}
