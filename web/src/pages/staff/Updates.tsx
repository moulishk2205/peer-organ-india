import { useState } from 'react';
import { api } from '../../lib/api';
import { fmtDateTime, title } from '../../lib/format';
import { useLiveRefresh } from '../../lib/live';
import { Badge, Card, Empty, ErrorBox, Field, Loading, Modal, PageHeader, useAction, useAsync } from '../../components/ui';
import { Sparkle } from '@phosphor-icons/react';
import { tr, trn } from '../../lib/i18n';

type U = { id: string; audience: string; kind: string; title: string; body: string; status: string; trigger: string | null; target: string; created_at: string; published_at: string | null; published_by_name: string | null };
const AUD: Record<string, string> = { RECIPIENT: tr("Patient"), LIVING_DONOR: tr("Living donor"), DONOR_FAMILY: tr("Donor family") };
const KIND_TONE: Record<string, string> = { URGENT: 'danger', ACTION: 'warn', MILESTONE: 'ok', INFO: 'info' };

const TEMPLATES: { label: string; audience: string; kind: string; title: string; body: string }[] = [
  { label: tr("Monthly antibody test due"), audience: 'RECIPIENT', kind: 'ACTION', title: tr("Your monthly antibody (PRA) test is due"), body: tr("Please give a blood sample at the transplant lab this week so your record stays current. Up-to-date results are needed for you to receive offers.") },
  { label: tr("Please call us"), audience: 'RECIPIENT', kind: 'URGENT', title: tr("Please call your transplant coordinator"), body: tr("Your transplant team needs to speak with you today. Please call the coordinator as soon as possible.") },
  { label: tr("Committee hearing scheduled"), audience: 'LIVING_DONOR', kind: 'ACTION', title: tr("Your Authorisation Committee hearing"), body: tr("Your hearing has been scheduled. Please bring original identity and relationship documents. You will be interviewed separately; you may withdraw at any time.") },
  { label: tr("Thank you to the family"), audience: 'DONOR_FAMILY', kind: 'INFO', title: tr("Thank you from the transplant team"), body: tr("Your family’s decision is being honoured with the utmost care. We will let you know, with your permission, when the gift has helped patients.") },
];

/**
 * Nothing reaches a patient, living donor or donor family unless a coordinator publishes it here.
 * System events (offer accepted, transplant done, committee decision…) arrive as drafts.
 */
export default function Updates() {
  const q = useAsync(() => api.get<U[]>('/updates'), []);
  useLiveRefresh(q.reload);
  const [edit, setEdit] = useState<U | null>(null);
  const [compose, setCompose] = useState(false);
  const { busy, run } = useAction();
  const drafts = (q.data ?? []).filter((u) => u.status === 'DRAFT');
  const history = (q.data ?? []).filter((u) => u.status !== 'DRAFT');

  return (
    <>
      <PageHeader
        eyebrow={tr("Families & patients")}
        title={tr("Patient & family updates")}
        sub={tr("Citizens see only what your hospital publishes here. System events create drafts — review the wording, remove anything sensitive, then publish. Recipients receive a content free SMS asking them to sign in.")}
        actions={<button className="btn primary" onClick={() => setCompose(true)}>{tr("Write an update")}</button>}
      />
      {q.loading ? <Loading /> : q.error ? <ErrorBox error={q.error} onRetry={q.reload} /> : (
        <div className="stack" style={{ gap: 16 }}>
          <Card title={tr("Awaiting your approval ({0})", drafts.length)} className={drafts.length ? 'accent' : ''}>
            {!drafts.length ? <Empty>{tr("No drafts. New ones appear automatically when offers are accepted, transplants are recorded or committees decide.")}</Empty> : (
              <div className="stack">
                {drafts.map((u) => (
                  <div key={u.id} className="card pad">
                    <div className="row between">
                      <div className="row"><Badge tone={KIND_TONE[u.kind]}>{title(u.kind)}</Badge><strong>{u.title}</strong></div>
                      <span className="faint">{AUD[u.audience]} · {u.target}</span>
                    </div>
                    <p style={{ marginTop: 8 }}>{u.body}</p>
                    <div className="row" style={{ marginTop: 8 }}>
                      <button className="btn sm primary" disabled={busy} onClick={async () => { if (await run(() => api.post(`/updates/${u.id}/publish`, {}), tr("Published to the citizen"))) await q.reload(); }}>{tr("Approve & publish")}</button>
                      <button className="btn sm" onClick={() => setEdit(u)}>{tr("Edit first")}</button>
                      <button className="btn sm ghost" disabled={busy} onClick={async () => { if (await run(() => api.post(`/updates/${u.id}/discard`, {}), tr("Discarded"))) await q.reload(); }}>{tr("Discard")}</button>
                      <span className="faint">{tr("Triggered by:")}{" "}{title(u.trigger ?? 'manual')} · {fmtDateTime(u.created_at)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
          <Card title={tr("Published & discarded")} pad={false}>
            {!history.length ? <Empty>{tr("Nothing yet.")}</Empty> : (
              <div className="table-wrap"><table className="table">
                <thead><tr><th>{tr("Update")}</th><th>{tr("To")}</th><th>{tr("Status")}</th><th>{tr("By")}</th><th>{tr("When")}</th></tr></thead>
                <tbody>{history.map((u) => (
                  <tr key={u.id}>
                    <td><Badge tone={KIND_TONE[u.kind]}>{title(u.kind)}</Badge> {u.title}</td>
                    <td className="small">{AUD[u.audience]}<div className="faint">{u.target}</div></td>
                    <td><Badge status={u.status} tone={u.status === 'PUBLISHED' ? 'ok' : ''} /></td>
                    <td className="small">{u.published_by_name ?? '—'}</td>
                    <td className="faint nowrap">{fmtDateTime(u.published_at ?? u.created_at)}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </Card>
        </div>
      )}
      {edit && <EditDraft u={edit} onClose={() => setEdit(null)} onDone={async () => { setEdit(null); await q.reload(); }} />}
      {compose && <Compose onClose={() => setCompose(false)} onDone={async () => { setCompose(false); await q.reload(); }} />}
    </>
  );
}

/** Gemini helpers: draft from facts, or translate. Output always lands in the editable fields for review. */
function AiTools({ audience, kind, title: t, body, onApply }: { audience: string; kind: string; title: string; body: string; onApply: (t: string, b: string) => void }) {
  const status = useAsync(() => api.get<{ enabled: boolean }>('/ai/status'), []);
  const [facts, setFacts] = useState('');
  const { busy, run } = useAction();
  if (!status.data?.enabled) return null;
  return (
    <div className="card pad ai-card stack" style={{ '--gap': '8px' } as React.CSSProperties}>
      <div className="row between"><strong className="small">{trn("{0} AI writing help {1}", { 0: <span className="ai-spark" aria-hidden><Sparkle size={16} weight="fill" /></span>, 1: <span className="basis">GEMINI</span> })}</strong><span className="faint">{tr("You review everything before publishing")}</span></div>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <input className="input" placeholder={tr("Key facts, e.g. 6-month review due, bring medicine card")} value={facts} onChange={(e) => setFacts(e.target.value)} aria-label={tr("Facts for AI draft")} />
        <button className="btn sm" disabled={busy || facts.length < 5} onClick={async () => { const r = await run(() => api.post('/ai/draft-update', { audience, kind, facts })); if (r) onApply(r.title, r.body); }}>{tr("Draft")}</button>
      </div>
      <div className="row">
        <span className="faint">{tr("Translate current text:")}</span>
        {(['ta', 'en'] as const).map((l) => (
          <button key={l} className="btn sm" disabled={busy || body.length < 3} onClick={async () => { const r = await run(() => api.post('/ai/translate', { title: t, body, target: l })); if (r) onApply(r.title, r.body); }}>{l === 'ta' ? <span lang="ta">தமிழ்</span> : 'English'}</button>
        ))}
        {busy && <span className="spinner" />}
      </div>
    </div>
  );
}

function EditDraft({ u, onClose, onDone }: { u: U; onClose: () => void; onDone: () => void }) {
  const [t, setT] = useState(u.title);
  const [b, setB] = useState(u.body);
  const [k, setK] = useState(u.kind);
  const { busy, run } = useAction();
  return (
    <Modal open onClose={onClose} title={tr("Edit and publish")} footer={<><button className="btn" onClick={onClose}>{tr("Cancel")}</button><button className="btn primary" disabled={busy} onClick={async () => { if (await run(() => api.post(`/updates/${u.id}/publish`, { title: t, body: b, kind: k }), tr("Published"))) onDone(); }}>{tr("Publish")}</button></>}>
      <div className="stack">
        <p className="faint">{trn("To: {0} · {1}. Do not include donor identity, the other family, or anything the citizen has not been told in person.", { 0: AUD[u.audience], 1: u.target })}</p>
        <AiTools audience={u.audience} kind={k} title={t} body={b} onApply={(nt, nb) => { setT(nt); setB(nb); }} />
        <Field label={tr("Type")}><select className="input" value={k} onChange={(e) => setK(e.target.value)}>{['INFO', 'ACTION', 'MILESTONE', 'URGENT'].map((x) => <option key={x} value={x}>{title(x)}</option>)}</select></Field>
        <Field label={tr("Title")}><input className="input" value={t} maxLength={140} onChange={(e) => setT(e.target.value)} /></Field>
        <Field label={tr("Message")}><textarea className="input" rows={6} maxLength={2000} value={b} onChange={(e) => setB(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function Compose({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [search, setSearch] = useState('');
  const targets = useAsync(() => api.get<{ audience: string; id: string; label: string }[]>(`/updates/targets?q=${encodeURIComponent(search)}`), [search]);
  const [target, setTarget] = useState<{ audience: string; id: string; label: string } | null>(null);
  const [f, setF] = useState({ kind: 'INFO', title: '', body: '' });
  const { busy, run } = useAction();
  return (
    <Modal open wide onClose={onClose} title={tr("Write an update")} footer={<><button className="btn" onClick={onClose}>{tr("Cancel")}</button><button className="btn primary" disabled={busy || !target || f.title.length < 3 || f.body.length < 10} onClick={async () => { if (await run(() => api.post('/updates', { audience: target!.audience, entityId: target!.id, ...f }), tr("Published"))) onDone(); }}>{tr("Publish")}</button></>}>
      <div className="grid cols-2">
        <div className="stack">
          <Field label={tr("Find the person")} hint={tr("Registry ID, pair number, case number or name — your hospital only")}><input className="input" value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
          <div className="stack" style={{ '--gap': '4px', maxHeight: 280, overflowY: 'auto' } as React.CSSProperties}>
            {(targets.data ?? []).map((x) => (
              <button key={x.id} type="button" className={`btn sm ${target?.id === x.id ? 'primary' : ''}`} style={{ justifyContent: 'flex-start', height: 'auto', padding: '8px 12px', whiteSpace: 'normal', textAlign: 'left' }} onClick={() => setTarget(x)}>
                <Badge tone="info">{AUD[x.audience]}</Badge> {x.label}
              </button>
            ))}
            {targets.data?.length === 0 && <span className="faint">{tr("No matches.")}</span>}
          </div>
        </div>
        <div className="stack">
          <Field label={tr("Start from a template (optional)")}>
            <select className="input" value="" onChange={(e) => { const tpl = TEMPLATES[Number(e.target.value)]; if (tpl) setF({ kind: tpl.kind, title: tpl.title, body: tpl.body }); }}>
              <option value="">—</option>
              {TEMPLATES.filter((tpl) => !target || tpl.audience === target.audience).map((tpl) => <option key={tpl.label} value={TEMPLATES.indexOf(tpl)}>{tpl.label}</option>)}
            </select>
          </Field>
          {target && <AiTools audience={target.audience} kind={f.kind} title={f.title} body={f.body} onApply={(nt, nb) => setF({ ...f, title: nt, body: nb })} />}
          <Field label={tr("Type")}><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{['INFO', 'ACTION', 'MILESTONE', 'URGENT'].map((x) => <option key={x} value={x}>{title(x)}</option>)}</select></Field>
          <Field label={tr("Title")}><input className="input" maxLength={140} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          <Field label={tr("Message")}><textarea className="input" rows={6} maxLength={2000} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
          <p className="faint">{tr("Publishing is your hospital’s approval. It is recorded in the audit log.")}</p>
        </div>
      </div>
    </Modal>
  );
}
