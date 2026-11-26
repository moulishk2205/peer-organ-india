import { useEffect, useRef } from 'react';

/**
 * Ambient "living" background for dashboards: slow ECG lifelines drifting across the page,
 * a faint donor–recipient network, and an occasional pulse travelling along a line (an organ
 * on its way). Very low contrast so content stays readable; paused when the tab is hidden and
 * static when the user prefers reduced motion.
 */
export function LivingBackground({ tone = 'light' }: { tone?: 'light' | 'dark' }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    const ctx = c.getContext('2d')!;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dark = tone === 'dark' || (tone === 'light' && document.documentElement.dataset.theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    const teal = dark ? '79,224,192' : '11,122,102';
    const gold = dark ? '214,178,106' : '167,128,47';
    let W = 0, H = 0, raf = 0, t = 0;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const lines = Array.from({ length: 5 }, (_, i) => ({ y: 0.15 + i * 0.18, speed: 0.15 + Math.random() * 0.25, phase: Math.random() * 1000, amp: 18 + Math.random() * 18, alpha: 0.05 + Math.random() * 0.05 }));
    const nodes = Array.from({ length: 34 }, () => ({ x: Math.random(), y: Math.random(), vx: (Math.random() - 0.5) * 0.00015, vy: (Math.random() - 0.5) * 0.00015 }));
    const pulses = Array.from({ length: 3 }, () => ({ line: Math.floor(Math.random() * 5), x: Math.random(), v: 0.0012 + Math.random() * 0.0015 }));
    const resize = () => {
      W = c.width = c.offsetWidth * dpr;
      H = c.height = c.offsetHeight * dpr;
    };
    resize();
    window.addEventListener('resize', resize);

    // ECG beat shape, repeated every `period` px
    const ecg = (x: number, period: number, amp: number) => {
      const p = ((x % period) + period) % period / period;
      if (p > 0.40 && p < 0.43) return -amp * 0.25 * Math.sin(((p - 0.40) / 0.03) * Math.PI);
      if (p > 0.46 && p < 0.48) return amp * ((p - 0.46) / 0.02) * 0.3;
      if (p >= 0.48 && p < 0.50) return amp * 0.3 - amp * 1.6 * ((p - 0.48) / 0.02);
      if (p >= 0.50 && p < 0.52) return -amp * 1.3 + amp * 1.5 * ((p - 0.50) / 0.02);
      if (p >= 0.52 && p < 0.54) return amp * 0.2 * (1 - (p - 0.52) / 0.02);
      if (p > 0.6 && p < 0.68) return -amp * 0.35 * Math.sin(((p - 0.6) / 0.08) * Math.PI);
      return 0;
    };

    const draw = () => {
      ctx.clearRect(0, 0, W, H);
      // network
      for (const n of nodes) {
        if (!reduce) { n.x += n.vx; n.y += n.vy; if (n.x < 0 || n.x > 1) n.vx *= -1; if (n.y < 0 || n.y > 1) n.vy *= -1; }
      }
      ctx.lineWidth = dpr * 0.6;
      for (let i = 0; i < nodes.length; i++)
        for (let j = i + 1; j < nodes.length; j++) {
          const d = Math.hypot((nodes[i].x - nodes[j].x) * W, (nodes[i].y - nodes[j].y) * H);
          const lim = 180 * dpr;
          if (d < lim) {
            ctx.strokeStyle = `rgba(${teal},${(1 - d / lim) * (dark ? 0.08 : 0.06)})`;
            ctx.beginPath(); ctx.moveTo(nodes[i].x * W, nodes[i].y * H); ctx.lineTo(nodes[j].x * W, nodes[j].y * H); ctx.stroke();
          }
        }
      for (const n of nodes) { ctx.fillStyle = `rgba(${teal},${dark ? 0.18 : 0.12})`; ctx.beginPath(); ctx.arc(n.x * W, n.y * H, 1.6 * dpr, 0, Math.PI * 2); ctx.fill(); }
      // lifelines
      const period = 520 * dpr;
      lines.forEach((l, li) => {
        const off = l.phase + t * l.speed * dpr;
        ctx.strokeStyle = `rgba(${teal},${l.alpha * (dark ? 1.6 : 1)})`;
        ctx.lineWidth = dpr * 1.2;
        ctx.beginPath();
        for (let x = 0; x <= W; x += 3 * dpr) {
          const y = l.y * H + ecg(x + off, period, l.amp * dpr);
          if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
        for (const p of pulses.filter((q) => q.line === li)) {
          if (!reduce) p.x = (p.x + p.v) % 1;
          const x = p.x * W;
          const y = l.y * H + ecg(x + off, period, l.amp * dpr);
          const g = ctx.createRadialGradient(x, y, 0, x, y, 14 * dpr);
          g.addColorStop(0, `rgba(${gold},${dark ? 0.55 : 0.35})`);
          g.addColorStop(1, `rgba(${gold},0)`);
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(x, y, 14 * dpr, 0, Math.PI * 2); ctx.fill();
        }
      });
      t++;
      if (!reduce && !document.hidden) raf = requestAnimationFrame(draw);
    };
    const onVis = () => { cancelAnimationFrame(raf); if (!document.hidden) raf = requestAnimationFrame(draw); };
    document.addEventListener('visibilitychange', onVis);
    draw();
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); document.removeEventListener('visibilitychange', onVis); };
  }, [tone]);
  return <canvas ref={ref} className="living-bg" aria-hidden />;
}
