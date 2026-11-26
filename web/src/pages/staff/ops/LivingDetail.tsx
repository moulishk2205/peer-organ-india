import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { useLiveRefresh } from '../../../lib/live';
import { ageFrom, fmtDate, fmtDateTime, pct, title } from '../../../lib/format';
import { Badge, Card, Confirm, ErrorBox, Field, KV, Loading, Modal, PageHeader, useAction, useAsync } from '../../../components/ui';
import { Documents } from '../../../components/Documents';
import { tr, trn, trs } from '../../../lib/i18n';

const hlaStr = (h: any) => (h ? ['A', 'B', 'DR'].map((l) => (h[l] ?? []).join(' ')).filter(Boolean).join(' · ') || '—' : '—');

export default function LivingDetail() {
  const { id } = useParams();
  const { can, user } = useAuth();
  const p = useAsync(() => api.get<any>(`/living/pairs/${id}`), [id]);
  useLiveRefresh(p.reload);
  const { busy, run } = useAction();
  const [hearingOpen, setHearingOpen] = useState(false);
  const [hearing, setHearing] = useState({ at: '', venue: 'SOTTO Hall' });
  const [decideFor, setDecideFor] = useState<any>(null);
  const [confirm, setConfirm] = useState<null | 'join' | 'leave' | 'transplanted'>(null);

  if (p.loading) return <Loading />;
  if (p.error) return <ErrorBox error={p.error} onRetry={p.reload} />;
  const d = p.data!;
  const c = d.compatibility ?? {};
  const isCommittee = can('AUTH_COMMITTEE');
  const isTeam = can('TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON') && user?.org_id === d.hospital_id;
  const allDocs = (d.requiredDocuments ?? []).every((r: any) => r.verified);

  const schedule = async () => {
    const r = await run(() => api.post(`/living/pairs/${id}/hearing`, { scheduledAt: new Date(hearing.at).toISOString(), venue: hearing.venue }), tr("Hearing scheduled; committee notified"));
    if (r) { setHearingOpen(false); await p.reload(); }
  };
  const doConfirm = async () => {
    const action = confirm;
    setConfirm(null);
    const r = action === 'transplanted'
      ? await run(() => api.post(`/living/pairs/${id}/transplanted`), tr("Transplant recorded"))
      : await run(() => api.post(`/living/pairs/${id}/exchange`, { join: action === 'join' }), action === 'join' ? tr("Pair joined the exchange pool") : tr("Pair left the exchange pool"));
    if (r) await p.reload();
  };

  return (
    <>
      <PageHeader
        eyebrow={tr("Living donor pair · {0}", d.hospital_name)}
        title={<span className="mono">{d.pair_no}</span>}
        sub={<>{trn("{0} donating to {1} · {2} ({3})", { 0: d.donor_name, 1: d.recipient_name, 2: title(d.relationship), 3: title(d.relation_category) })}</>}
        actions={
          <>
            <Badge status={d.status} />
            {isTeam && d.status === 'DOCS_PENDING' && <button className="btn primary" disabled={!allDocs} title={allDocs ? '' : tr("Verify all required documents first")} onClick={() => setHearingOpen(true)}>{tr("Schedule committee hearing")}</button>}
            {isTeam && d.status === 'APPROVED' && !c.compatible && <button className="btn" onClick={() => setConfirm('join')}>{tr("Join exchange pool")}</button>}
            {isTeam && d.status === 'IN_EXCHANGE_POOL' && <button className="btn" onClick={() => setConfirm('leave')}>{tr("Leave pool")}</button>}
            {can('TRANSPLANT_SURGEON', 'TRANSPLANT_COORDINATOR') && user?.org_id === d.hospital_id && ['APPROVED', 'EXCHANGE_MATCHED'].includes(d.status) && <button className="btn primary" onClick={() => setConfirm('transplanted')}>{tr("Mark transplanted")}</button>}
          </>
        }
      />

      {d.flags?.some((f: any) => !f.resolved_at) && (
        <div className="alert-box warn" style={{ marginBottom: 16 }}>
          <strong>{tr("Integrity flags open.")}</strong> {d.flags.filter((f: any) => !f.resolved_at).map((f: any) => `${title(f.code)} (${f.severity})`).join(' · ')}{tr(". HIGH flags block committee approval until the SOTTO resolves them.")}
        </div>
      )}

      <div className="grid cols-2">
        <Card title={tr("Donor")}>
          <KV items={[
            [tr("Name"), d.donor_name],
            [tr("Age / sex"), `${ageFrom(d.donor_dob)} y · ${d.donor_sex}`],
            [tr("Blood group"), <strong>{d.donor_blood_group}</strong>],
            ['HLA', <span className="mono">{hlaStr(d.donor_hla)}</span>],
            [tr("Weight"), d.donor_weight_kg ? `${d.donor_weight_kg} kg` : '—'],
            [tr("Nationality"), d.donor_nationality],
            [tr("Mobile"), d.donor_phone ?? '—'],
            [tr("Clinical"), [d.donor_clinical?.egfr && `eGFR ${d.donor_clinical.egfr}`, d.donor_clinical?.diabetes && tr("Diabetes"), d.donor_clinical?.hypertension && tr("Hypertension")].filter(Boolean).join(' · ') || '—'],
          ]} />
        </Card>
        <Card title={tr("Recipient")}>
          <KV items={[
            [tr("Name"), <Link to={`/staff/recipients/${d.recipient_id}`}>{d.recipient_name}</Link>],
            [tr("Registry ID"), <span className="mono">{d.registry_id}</span>],
            [tr("Age / sex"), `${ageFrom(d.recipient_dob)} y · ${d.recipient_sex}`],
            [tr("Blood group"), <strong>{d.recipient_blood_group}</strong>],
            ['HLA', <span className="mono">{hlaStr(d.recipient_hla)}</span>],
            [tr("Unacceptable antigens"), (d.unacceptable_antigens ?? []).join(', ') || tr("None")],
            ['cPRA', `${d.cpra}%`],
            [tr("Nationality"), d.recipient_nationality],
          ]} />
        </Card>
        <Card title={tr("Compatibility")}>
          <KV items={[
            ['ABO', c.abo ? <Badge tone="ok">{tr("Compatible")}</Badge> : <Badge tone="danger">{tr("Incompatible")}</Badge>],
            [tr("Virtual crossmatch"), c.virtualCrossmatchPositive ? <Badge tone="danger">{trn("Positive — {0}", { 0: (c.conflicts ?? []).join(', ') })}</Badge> : <Badge tone="ok">{tr("Negative")}</Badge>],
            [tr("HLA mismatches (A-B-DR)"), c.mismatches ? `${c.mismatches.A}-${c.mismatches.B}-${c.mismatches.DR} (${c.mismatches.total}/6)` : '—'],
            [tr("Overall"), c.compatible ? tr("Directly compatible pair") : tr("Incompatible — eligible for paired exchange once approved")],
            [tr("AI: P(graft functioning at 1 year)"), d.ai ? <strong>{pct(d.ai.probability)}</strong> : '—'],
          ]} />
          <p className="faint" style={{ marginTop: 8 }}>{tr("AI estimate from a model trained on synthetic data; decision support only.")}</p>
        </Card>
        <Card title={tr("Required documents")}>
          <div className="stack" style={{ '--gap': '4px' } as React.CSSProperties}>
            {(d.requiredDocuments ?? []).map((r: any) => (
              <div key={r.type} className="row between small"><span>{trs(r.label)}</span>{r.verified ? <Badge tone="ok">{tr("Verified")}</Badge> : <Badge tone="warn">{tr("Pending")}</Badge>}</div>
            ))}
          </div>
        </Card>
      </div>

      <div style={{ marginTop: 16 }}>
        <Documents entityType="living_pair" entityId={d.id} required={(d.requiredDocuments ?? []).map((r: any) => r.type)} onChange={p.reload} />
      </div>

      <div className="grid cols-2" style={{ marginTop: 16 }}>
        <Card title={tr("Authorisation Committee hearings")}>
          {d.hearings.length === 0 ? <p className="muted">{tr("No hearing scheduled.")}</p> : (
            <div className="stack">
              {d.hearings.map((h: any) => (
                <div key={h.id} className="card pad">
                  <div className="row between">
                    <strong>{fmtDateTime(h.scheduled_at)}</strong>
                    {h.decision ? <Badge status={h.decision} /> : <Badge tone="info">{tr("Scheduled")}</Badge>}
                  </div>
                  <div className="faint">{h.venue}</div>
                  {h.decision_notes && <p className="small" style={{ marginTop: 4 }}>{h.decision_notes}</p>}
                  {h.video_ref && <div className="faint">{trn("Video: {0}", { 0: h.video_ref })}</div>}
                  {isCommittee && (!h.decision || h.decision === 'DEFERRED') && <button className="btn sm primary" style={{ marginTop: 8 }} onClick={() => setDecideFor(h)}>{tr("Record decision")}</button>}
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card title={tr("Integrity flags")}>
          {d.flags.length === 0 ? <p className="muted">{tr("No flags raised.")}</p> : (
            <div className="stack">
              {d.flags.map((f: any) => (
                <div key={f.id} className="small">
                  <div className="row"><Badge status={f.severity} /> <strong>{title(f.code)}</strong> {f.resolved_at && <Badge tone="ok">{tr("Resolved")}</Badge>}</div>
                  <div className="muted">{trs(f.details)}</div>
                  {f.resolution && <div className="faint">{trn("Resolution: {0}", { 0: f.resolution })}</div>}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Modal open={hearingOpen} onClose={() => setHearingOpen(false)} title={tr("Schedule Authorisation Committee hearing")} footer={<><button className="btn" onClick={() => setHearingOpen(false)}>{tr("Cancel")}</button><button className="btn primary" disabled={busy || !hearing.at} onClick={schedule}>{tr("Schedule")}</button></>}>
        <div className="stack">
          <Field label={tr("Date & time")}><input className="input" type="datetime-local" value={hearing.at} onChange={(e) => setHearing({ ...hearing, at: e.target.value })} /></Field>
          <Field label={tr("Venue")}><input className="input" value={hearing.venue} onChange={(e) => setHearing({ ...hearing, venue: e.target.value })} /></Field>
        </div>
      </Modal>

      {decideFor && <DecisionModal hearing={decideFor} relation={d.relation_category} onClose={() => setDecideFor(null)} onDone={async () => { setDecideFor(null); await p.reload(); }} />}

      <Confirm
        open={!!confirm}
        onClose={() => setConfirm(null)}
        onConfirm={doConfirm}
        busy={busy}
        title={confirm === 'transplanted' ? tr("Record living-donor transplant") : confirm === 'join' ? tr("Join paired exchange pool") : tr("Leave exchange pool")}
      >
        {confirm === 'transplanted' ? tr("This marks the pair and the recipient listing as transplanted.") : confirm === 'join' ? tr("The pair will be considered in the next statewide exchange matching run. Donor and recipient identities are not shared with other hospitals until a match is approved.") : tr("The pair will no longer be considered for exchange.")}
      </Confirm>
    </>
  );
}

function DecisionModal({ hearing, relation, onClose, onDone }: { hearing: any; relation: string; onClose: () => void; onDone: () => void }) {
  const { user } = useAuth();
  const dir = useAsync(() => api.get<any[]>('/staff/directory?role=AUTH_COMMITTEE'), []);
  const { busy, run } = useAction();
  const [decision, setDecision] = useState('APPROVED');
  const [notes, setNotes] = useState('');
  const [videoRef, setVideoRef] = useState('');
  const [members, setMembers] = useState<string[]>(user ? [user.id] : []);
  const toggle = (id: string) => setMembers((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
  const submit = async () => {
    const r = await run(() => api.post(`/living/hearings/${hearing.id}/decision`, { decision, notes, members, videoRef: videoRef || undefined }), tr("Decision recorded"));
    if (r) onDone();
  };
  const needVideo = relation === 'OTHER' && decision === 'APPROVED';
  return (
    <Modal open onClose={onClose} title={tr("Committee decision")} footer={<><button className="btn" onClick={onClose}>{tr("Cancel")}</button><button className="btn primary" disabled={busy || members.length < 3 || notes.length < 10 || (needVideo && !videoRef)} onClick={submit}>{tr("Record decision")}</button></>}>
      <div className="stack">
        <Field label={tr("Decision")}>
          <select className="input" value={decision} onChange={(e) => setDecision(e.target.value)}>
            <option value="APPROVED">{tr("Approved")}</option>
            <option value="REJECTED">{tr("Rejected")}</option>
            <option value="DEFERRED">{tr("Deferred (more information needed)")}</option>
          </select>
        </Field>
        <Field label={tr("Members present (at least 3)")}>
          {dir.loading ? <Loading /> : (
            <div className="stack" style={{ '--gap': '4px' } as React.CSSProperties}>
              {(dir.data ?? []).map((m) => (
                <label key={m.id} className="check"><input type="checkbox" checked={members.includes(m.id)} onChange={() => toggle(m.id)} /> {m.name} <span className="faint">{m.designation}</span></label>
              ))}
            </div>
          )}
        </Field>
        <Field label={tr("Reasons / observations")} hint={tr("Record how relationship, voluntariness and absence of payment were established.")}><textarea className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <Field label={tr("Video recording reference{0}", needVideo ? ' (mandatory for unrelated donors)' : '')}><input className="input" value={videoRef} onChange={(e) => setVideoRef(e.target.value)} placeholder={tr("e.g. archive ID or file reference")} /></Field>
        <p className="faint">{trn("Hearing on {0}.", { 0: fmtDate(hearing.scheduled_at) })}</p>
      </div>
    </Modal>
  );
}
