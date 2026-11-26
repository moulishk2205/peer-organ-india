/**
 * The organ journey timeline, in scroll "units". One unit is a fraction of the viewport height
 * (see UNIT_VH). Everything on the stage is a pure function of the unit position, so scrolling
 * back plays every act in reverse.
 */
export const ORGANS = ['heart', 'kidney', 'liver', 'lungs'] as const;
export type OrganKey = (typeof ORGANS)[number];

/** The order the four organs stand in at the finale (top of the body to the bottom). */
export const FINALE_ORDER: OrganKey[] = ['heart', 'lungs', 'liver', 'kidney'];

export const HOLD: Record<OrganKey, [number, number]> = {
  heart: [0, 2.2],
  kidney: [3.3, 4.4],
  liver: [5.5, 6.6],
  lungs: [7.7, 8.6],
};
/** Organ to organ handovers: [from, to, start, end, swirl direction]. */
export const MORPHS: [OrganKey, OrganKey, number, number, 1 | -1][] = [
  ['heart', 'kidney', 2.2, 3.3, 1],
  ['kidney', 'liver', 4.4, 5.5, -1],
  ['liver', 'lungs', 6.6, 7.7, 1],
];
/** The peak: the lungs come apart and build all four organs at once. */
export const PEAK: [number, number] = [8.6, 9.9];
export const TOTAL = 11.2;

/** Scroll length of one unit, in viewport heights. */
export const UNIT_VH = { desktop: 0.7, mobile: 0.6 };

/** Copy windows: [fade in start, fade in end, fade out start, fade out end]. */
export const COPY: Record<'hero' | OrganKey | 'finale', [number, number, number, number]> = {
  hero: [-2, -1, 0.75, 1.05],
  heart: [1.05, 1.32, 1.95, 2.25],
  kidney: [3.2, 3.5, 4.15, 4.45],
  liver: [5.4, 5.7, 6.35, 6.65],
  lungs: [7.6, 7.9, 8.45, 8.75],
  finale: [9.55, 9.95, 99, 99],
};

/** Where the reader should land to read a chapter (used when keyboard focus moves into it). */
export const READ_AT: Record<'hero' | OrganKey | 'finale', number> = { hero: 0, heart: 1.6, kidney: 3.8, liver: 6, lungs: 8.1, finale: 10.6 };

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const ramp = (u: number, a: number, b: number) => clamp01((u - a) / (b - a));
export const smooth = (x: number) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
export const easeInOutCubic = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** 0 → 1 → 0 visibility of a copy window. */
export function windowVis(u: number, w: [number, number, number, number]) {
  return smooth(ramp(u, w[0], w[1])) * (1 - smooth(ramp(u, w[2], w[3])));
}
