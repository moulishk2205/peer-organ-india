import { aboCompatible, virtualCrossmatch, type Hla } from '../domain/medical.js';

export type ExchangePair = {
  id: string;
  pairNo: string;
  hospitalId: string;
  donorBloodGroup: string;
  donorHla: Hla;
  donorAge: number;
  recipientBloodGroup: string;
  recipientHla: Hla;
  recipientUnacceptable: string[];
  recipientAge: number;
};

export type Cycle = { pairs: string[]; pairNos: string[]; size: number; weight: number; edges: { donorOf: string; to: string; score: number }[] };

/**
 * Paired kidney exchange ("swap") solver.
 * Builds a directed compatibility graph (donor of pair i → recipient of pair j) and selects a
 * set of vertex-disjoint 2- and 3-way cycles that maximises the number of transplants, then
 * total match quality. Cycles are capped at 3 because all surgeries in a cycle must run
 * simultaneously. Exact branch-and-bound with a time budget; falls back to the best found.
 */
export function solveExchange(pairs: ExchangePair[], score: (donor: ExchangePair, recipient: ExchangePair) => number, opts: { maxCycle?: 2 | 3; timeMs?: number } = {}) {
  const maxCycle = opts.maxCycle ?? 3;
  const n = pairs.length;
  const adj: Map<number, number>[] = pairs.map(() => new Map());
  let edgeCount = 0;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const d = pairs[i];
      const r = pairs[j];
      if (!aboCompatible(d.donorBloodGroup, r.recipientBloodGroup)) continue;
      if (virtualCrossmatch(d.donorHla, r.recipientUnacceptable).positive) continue;
      adj[i].set(j, score(d, r));
      edgeCount++;
    }

  const cycles: { v: number[]; w: number }[] = [];
  for (let a = 0; a < n; a++) {
    for (const [b, wab] of adj[a]) {
      if (b <= a) continue;
      const wba = adj[b].get(a);
      if (wba !== undefined) cycles.push({ v: [a, b], w: wab + wba });
      if (maxCycle < 3) continue;
      for (const [c, wbc] of adj[b]) {
        if (c <= a || c === b) continue;
        const wca = adj[c].get(a);
        if (wca !== undefined) cycles.push({ v: [a, b, c], w: wab + wbc + wca });
      }
    }
    // a → c → b → a orientation for 3-cycles is found when iterating from a via c.
  }
  // Prefer larger and better cycles first for faster convergence.
  cycles.sort((x, y) => y.v.length - x.v.length || y.w - x.w);

  const deadline = Date.now() + (opts.timeMs ?? 2000);
  let best = { chosen: [] as number[], count: 0, weight: 0 };
  const used = new Uint8Array(n);
  const byVertex: number[][] = pairs.map(() => []);
  cycles.forEach((c, idx) => c.v.forEach((v) => byVertex[v].push(idx)));
  let timedOut = false;

  const search = (start: number, chosen: number[], count: number, weight: number, free: number) => {
    if (count > best.count || (count === best.count && weight > best.weight)) best = { chosen: [...chosen], count, weight };
    if (Date.now() > deadline) {
      timedOut = true;
      return;
    }
    // Upper bound: even covering every remaining coverable pair cannot beat the incumbent.
    if (count + free < best.count) return;
    for (let k = start; k < cycles.length; k++) {
      const c = cycles[k];
      if (c.v.some((v) => used[v])) continue;
      c.v.forEach((v) => (used[v] = 1));
      chosen.push(k);
      search(k + 1, chosen, count + c.v.length, weight + c.w, free - c.v.length);
      chosen.pop();
      c.v.forEach((v) => (used[v] = 0));
      if (timedOut) return;
    }
  };
  const coverable = new Set(cycles.flatMap((c) => c.v)).size;
  search(0, [], 0, 0, coverable);

  const result: Cycle[] = best.chosen.map((k) => {
    const c = cycles[k].v;
    const edges = c.map((from, i) => {
      const to = c[(i + 1) % c.length];
      return { donorOf: pairs[from].pairNo, to: pairs[to].pairNo, score: Math.round((adj[from].get(to) ?? 0) * 1000) / 1000 };
    });
    return { pairs: c.map((i) => pairs[i].id), pairNos: c.map((i) => pairs[i].pairNo), size: c.length, weight: Math.round(cycles[k].w * 1000) / 1000, edges };
  });
  return {
    cycles: result,
    stats: { poolSize: n, edges: edgeCount, candidateCycles: cycles.length, transplants: best.count, optimal: !timedOut },
  };
}
