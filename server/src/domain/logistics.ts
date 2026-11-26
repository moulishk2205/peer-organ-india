export type LatLng = { lat: number; lng: number };

export function haversineKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export type Mode = 'ROAD' | 'GREEN_CORRIDOR' | 'AIR' | 'RAIL';

/**
 * Transport model. Road distance ≈ 1.35 × straight-line in Indian road networks.
 * Fixed overheads cover loading, airport transfers and handover. A routing provider
 * (e.g. a maps API with live traffic) can replace `estimate` without touching callers.
 */
const MODES: Record<Mode, { speedKmh: number; overheadMin: number; detour: number; minKm: number; maxKm: number }> = {
  ROAD: { speedKmh: 38, overheadMin: 15, detour: 1.35, minKm: 0, maxKm: 900 },
  GREEN_CORRIDOR: { speedKmh: 65, overheadMin: 20, detour: 1.3, minKm: 0, maxKm: 400 },
  AIR: { speedKmh: 550, overheadMin: 110, detour: 1.05, minKm: 150, maxKm: 4000 },
  RAIL: { speedKmh: 70, overheadMin: 60, detour: 1.2, minKm: 100, maxKm: 1500 },
};

export function estimate(from: LatLng, to: LatLng) {
  const km = haversineKm(from, to);
  const options = (Object.keys(MODES) as Mode[])
    .filter((m) => km >= MODES[m].minKm && km <= MODES[m].maxKm)
    .map((m) => {
      const cfg = MODES[m];
      const dist = km * cfg.detour;
      return { mode: m, distanceKm: Math.round(dist * 10) / 10, etaMinutes: Math.round(cfg.overheadMin + (dist / cfg.speedKmh) * 60) };
    })
    .sort((a, b) => a.etaMinutes - b.etaMinutes);
  if (options.length === 0) options.push({ mode: 'ROAD', distanceKm: Math.round(km * 1.35), etaMinutes: Math.round(15 + ((km * 1.35) / 38) * 60) });
  return { straightKm: Math.round(km * 10) / 10, best: options[0], options };
}

export function hoursSince(t: Date | string | null | undefined, now = new Date()): number {
  if (!t) return 0;
  return Math.max(0, (now.getTime() - new Date(t).getTime()) / 3_600_000);
}
