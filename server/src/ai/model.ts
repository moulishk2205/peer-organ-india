import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Native evaluator for XGBoost JSON tree dumps (trained in ml/train.py).
 * Running inference in-process keeps the deployment to a single Node service and makes
 * every prediction reproducible and auditable.
 */
type Node = { nodeid: number; leaf?: number; split?: string; split_condition?: number; yes?: number; no?: number; missing?: number; children?: Node[] };

export type ModelFile = {
  name: string;
  target: string;
  framework: string;
  features: string[];
  bias: number;
  trees: Node[];
  metrics: Record<string, unknown>;
  feature_means: Record<string, number>;
  importance: { feature: string; share: number }[];
  data: string;
  test_vectors: { x: number[]; p: number }[];
  monotone_constraints: Record<string, number>;
};

type Compiled = { split: number; cond: number; yes: number; no: number; missing: number; leaf: number; isLeaf: boolean }[];

export class TreeModel {
  readonly compiled: Compiled[];
  readonly index: Map<string, number>;
  constructor(readonly file: ModelFile) {
    this.index = new Map(file.features.map((f, i) => [f, i]));
    this.compiled = file.trees.map((t) => this.compile(t));
  }

  private compile(root: Node): Compiled {
    const out: Compiled = [];
    const walk = (n: Node) => {
      const isLeaf = n.leaf !== undefined;
      out[n.nodeid] = {
        isLeaf,
        leaf: n.leaf ?? 0,
        split: isLeaf ? -1 : this.index.get(n.split!)!,
        cond: n.split_condition ?? 0,
        yes: n.yes ?? -1,
        no: n.no ?? -1,
        missing: n.missing ?? n.yes ?? -1,
      };
      n.children?.forEach(walk);
    };
    walk(root);
    return out;
  }

  margin(x: number[]): number {
    let s = this.file.bias;
    for (const t of this.compiled) {
      let i = 0;
      while (!t[i].isLeaf) {
        const v = x[t[i].split];
        i = v === undefined || Number.isNaN(v) ? t[i].missing : v < t[i].cond ? t[i].yes : t[i].no;
      }
      s += t[i].leaf;
    }
    return s;
  }

  predictVector(x: number[]): number {
    return 1 / (1 + Math.exp(-this.margin(x)));
  }

  vectorize(features: Record<string, number>): number[] {
    return this.file.features.map((f) => {
      const v = features[f];
      if (v === undefined || v === null || Number.isNaN(v)) return this.file.feature_means[f] ?? 0;
      return Number(v);
    });
  }

  predict(features: Record<string, number>): number {
    return this.predictVector(this.vectorize(features));
  }

  /**
   * Local explanation: for each feature, how much the prediction moves if that feature
   * were replaced by the population average. Positive = this feature raises the probability.
   */
  explain(features: Record<string, number>, top = 6) {
    const x = this.vectorize(features);
    const p = this.predictVector(x);
    const contribs = this.file.features
      .filter((f) => !f.startsWith('organ_'))
      .map((f) => {
        const i = this.index.get(f)!;
        const alt = [...x];
        alt[i] = this.file.feature_means[f] ?? 0;
        return { feature: f, value: x[i], effect: +(p - this.predictVector(alt)).toFixed(4) };
      })
      .filter((c) => Math.abs(c.effect) >= 0.001)
      .sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect))
      .slice(0, top);
    return { probability: +p.toFixed(4), contributions: contribs };
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
const candidates = [path.join(here, 'models'), path.join(here, '..', '..', 'src', 'ai', 'models')];

function load(name: string): TreeModel | null {
  for (const dir of candidates) {
    const f = path.join(dir, `${name}.json`);
    if (fs.existsSync(f)) return new TreeModel(JSON.parse(fs.readFileSync(f, 'utf8')));
  }
  console.warn(`[ai] model ${name} not found — run "python ml/train.py". AI scores disabled.`);
  return null;
}

let graft: TreeModel | null | undefined;
let util: TreeModel | null | undefined;
export const models = {
  get graft() {
    if (graft === undefined) graft = load('graft_survival');
    return graft;
  },
  get util() {
    if (util === undefined) util = load('non_utilization');
    return util;
  },
};
