import { useEffect, useRef, useState, type RefObject } from 'react';

export function useMedia(query: string, fallback = false) {
  const [match, setMatch] = useState(() => (typeof window === 'undefined' ? fallback : window.matchMedia(query).matches));
  useEffect(() => {
    const m = window.matchMedia(query);
    const h = () => setMatch(m.matches);
    h();
    m.addEventListener('change', h);
    return () => m.removeEventListener('change', h);
  }, [query]);
  return match;
}

export const useReducedMotion = () => useMedia('(prefers-reduced-motion: reduce)');

/** True once (or while) the element is in view. */
export function useInView<T extends Element>(ref: RefObject<T | null>, { once = true, margin = '0px 0px -12% 0px', threshold = 0.15 } = {}) {
  // With reduced motion there is nothing to reveal: content is visible from the start.
  const [seen, setSeen] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Belt and braces: IntersectionObserver plus a cheap geometry check on scroll, so content
    // can never stay hidden if observers are throttled (background tabs, embedded webviews).
    const check = () => {
      const r = el.getBoundingClientRect();
      // In "once" mode anything that has reached the viewport — including sections the reader
      // jumped past — counts as seen, so nothing is left invisible above the fold.
      const reached = r.top < window.innerHeight * 0.9;
      if (once ? reached : reached && r.bottom > 0) setSeen(true);
      else if (!once) setSeen(false);
    };
    const io = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(([e]) => (e.isIntersecting ? setSeen(true) : !once && setSeen(false)), { rootMargin: margin, threshold })
      : null;
    io?.observe(el);
    check();
    window.addEventListener('scroll', check, { passive: true });
    window.addEventListener('resize', check);
    return () => {
      io?.disconnect();
      window.removeEventListener('scroll', check);
      window.removeEventListener('resize', check);
    };
  }, [ref, once, margin, threshold]);
  return seen;
}

/**
 * Scroll progress (0…1) of a tall section: 0 when its top reaches the viewport top,
 * 1 when its bottom reaches the viewport bottom. rAF-throttled, passive listeners.
 */
export function useSectionProgress<T extends HTMLElement>(ref: RefObject<T | null>, mode: 'pin' | 'pass' = 'pin') {
  const [p, setP] = useState(0);
  useEffect(() => {
    // One layout read per scroll event, no writes; React batches the state update.
    const calc = () => {
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight;
      const v = mode === 'pin' ? -r.top / Math.max(1, r.height - vh) : (vh * 0.62 - r.top) / Math.max(1, r.height);
      setP(Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000);
    };
    calc();
    window.addEventListener('scroll', calc, { passive: true });
    window.addEventListener('resize', calc);
    return () => {
      window.removeEventListener('scroll', calc);
      window.removeEventListener('resize', calc);
    };
  }, [ref, mode]);
  return p;
}

/** Animated count-up once `active` becomes true. */
export function useCountUp(target: number | null | undefined, active: boolean, duration = 1600) {
  const [v, setV] = useState(0);
  const reduce = useReducedMotion();
  const started = useRef(false);
  useEffect(() => {
    if (target === null || target === undefined || !active || started.current) return;
    started.current = true;
    if (reduce) return void setV(target);
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / duration);
      setV(Math.round(target * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, active, duration, reduce]);
  return v;
}
