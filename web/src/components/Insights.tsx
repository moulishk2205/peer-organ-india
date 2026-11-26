import { Card } from './ui';
import { Lightbulb, TrendUp, WarningCircle, type Icon } from '@phosphor-icons/react';
import { tr, trs } from '../lib/i18n';

export type Insight = { kind: 'pro' | 'con' | 'consider'; title: string; detail: string; basis: 'rule' | 'ai' };

const COLS: [Insight['kind'], string, Icon][] = [
  ['pro', tr("Potential benefits"), TrendUp],
  ['con', tr("Potential risks"), WarningCircle],
  ['consider', tr("Worth considering"), Lightbulb],
];

/**
 * Plain-language pros / cons / considerations for a donor–recipient pair. Each item is derived
 * from a specific data point or from the AI explanation, and is labelled accordingly.
 * Decision support for the transplant team — never a recommendation.
 */
export function InsightsPanel({ insights, title = tr("Clinical insights for this pair") }: { insights: Insight[] | undefined; title?: string }) {
  if (!insights) return null;
  return (
    <Card title={title}>
      <div className="insights">
        {COLS.map(([k, label, Ico]) => {
          const items = insights.filter((i) => i.kind === k);
          return (
            <div key={k} className="insight-col">
              <h4><span className={k === 'pro' ? 'ok-text' : k === 'con' ? 'danger-text' : 'warn-text'} aria-hidden><Ico size={16} weight="bold" /></span>{label}</h4>
              {items.length === 0 ? <p className="faint">{tr("None identified.")}</p> : items.map((i) => (
                <div key={trs(i.title)} className={`insight ${k}`}>
                  <strong>{trs(i.title)}{i.basis === 'ai' && <span className="basis">AI</span>}</strong>
                  <p>{trs(i.detail)}</p>
                </div>
              ))}
            </div>
          );
        })}
      </div>
      <p className="faint" style={{ marginTop: 8 }}>{tr("Generated from the recorded data, the medical rules and the AI explanation. It supports — never replaces — the judgement of the transplant team, and it never uses nonmedical attributes.")}</p>
    </Card>
  );
}
