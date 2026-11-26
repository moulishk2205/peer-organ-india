import { useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';

const media = () => (typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null);
const read = (): Theme | null => {
  try {
    const t = localStorage.getItem('po-theme');
    return t === 'light' || t === 'dark' ? t : null;
  } catch {
    return null;
  }
};

/** Light or dark for the signed-in workspace: follows the device until the user picks one. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => read() ?? (media()?.matches ? 'dark' : 'light'));
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);
  useEffect(() => {
    const m = media();
    if (!m) return;
    const follow = () => { if (!read()) setTheme(m.matches ? 'dark' : 'light'); };
    m.addEventListener('change', follow);
    return () => m.removeEventListener('change', follow);
  }, []);
  const toggle = () =>
    setTheme((t) => {
      const next: Theme = t === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem('po-theme', next);
      } catch {
        /* private mode: the choice lasts for this page only */
      }
      return next;
    });
  return { theme, toggle };
}
