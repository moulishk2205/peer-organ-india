import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, qs } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { useLiveRefresh } from '../../../lib/live';
import { fmtDateTime, fmtRelative, ORGANS, parseHla, STAGES, title } from '../../../lib/format';
import { Badge, Card, Confirm, Empty, ErrorBox, Field, KV, Loading, Modal, PageHeader, Tabs, useAction, useAsync } from '../../../components/ui';
import { Documents } from '../../../components/Documents';
import { ESignPanel } from '../../../components/ESign';
import { AddOrgans, OrganCard } from './CaseOrgans';
import { BloodSelect, CarePrefsFields, CareSummary, cleanCare, fmtHla, HlaFields, hlaToText, num, toLocalInput, type CarePrefs } from './shared';
import { Check } from '@phosphor-icons/react';
import { tr, trn, trs } from '../../../lib/i18n';

type Tab = 'overview' | 'braindeath' | 'consent' | 'organs' | 'documents' | 'room' | 'timeline';

const STAGE_INDEX: Record<string, number> = { ALERT: 0, BRAIN_DEATH_TESTING: 1, BRAIN_DEATH_CONFIRMED: 1, FAMILY_CONSENT: 2, WORKUP: 3, ALLOCATION: 4, RETRIEVAL: 5, CLOSED: 6 };

function Stepper({ stage }: { stage: string }) {
  const failed = stage === 'NOT_PROCEEDING';
  const cur = STAGE_INDEX[stage] ?? 0;
  return (
    <div className="stepper" aria-label={tr("Case progress")}>
      {STAGES.map(([k, label], i) => {
        const cls = stage === 'CLOSED' ? 'done' : i < cur ? 'done' : i === cur ? (failed ? 'failed' : 'current') : '';
        return (
          <div key={k} className={`step ${cls}`}>
            <div className="bubble">{cls === 'done' ? <Check size={12} weight="bold" aria-hidden /> : i + 1}</div>
            {label}
          </div>
        );
      })}
    </div>
  );
}

export default function CaseDetail() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const q = useAsync(() => api.get<any>(`/cases/${id}`), [id]);
  useLiveRefresh(q.reload, 'case', id);
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(window.location.search).get('tab') as Tab) || 'overview');
  const [closeOpen, setCloseOpen] = useState(false);
  const [closeOutcome, setCloseOutcome] = useState<'CLOSED' | 'NOT_PROCEEDING'>('CLOSED');
  const [closeReason, setCloseReason] = useState('');
  const [clampOpen, setClampOpen] = useState(false);
  const [clampAt, setClampAt] = useState(toLocalInput());
  const { busy, run } = useAction();

  if (q.loading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} onRetry={q.reload} />;
  const c = q.data!;
  const full: boolean = c.full;
  const closed = ['CLOSED', 'NOT_PROCEEDING'].includes(c.stage);
  const canWrite = full && can('ICU_PHYSICIAN', 'TRANSPLANT_COORDINATOR');

  const tabs: [Tab, string][] = full
    ? [['overview', tr("Overview")], ['braindeath', tr("Brainstem death")], ['consent', tr("Consent")], ['organs', tr("Organs ({0})", c.organs.length)], ['documents', tr("Documents")], ['room', tr("Case room")], ['timeline', tr("Timeline")]]
    : [['overview', tr("Clinical summary")], ['organs', tr("Your offers")], ['room', tr("Case room")]];

  const doClose = async () => {
    const r = await run(() => api.post(`/cases/${id}/close`, { outcome: closeOutcome, reason: closeReason }), tr("Case closed"));
    if (r) {
      setCloseOpen(false);
      q.reload();
    }
  };
  const doClamp = async () => {
    const r = await run(() => api.post(`/cases/${id}/cross-clamp`, { at: new Date(clampAt).toISOString() }), tr("Cross clamp recorded — viability clocks started"));
    if (r) {
      setClampOpen(false);
      q.reload();
    }
  };

  return (
    <>
      <PageHeader
        eyebrow={tr("Donor case · {0}", c.hospital_name)}
        title={<span className="row"><span className="mono" style={{ fontSize: 20 }}>{c.case_no}</span><Badge status={c.stage} /></span>}
        sub={<>{c.age}{tr("y")}{" "}{c.sex} · {c.blood_group ?? tr("blood group pending")} · {c.cause_of_death}{c.is_mlc && <> · <Badge tone="warn">MLC</Badge></>}</>}
        actions={
          <>
            {canWrite && c.stage === 'ALLOCATION' && !c.cross_clamp_at && <button className="btn primary" onClick={() => setClampOpen(true)}>{tr("Record cross clamp")}</button>}
            {canWrite && !closed && <button className="btn" onClick={() => setCloseOpen(true)}>{tr("Close case")}</button>}
          </>
        }
      />
      {c.stage_reason && <div className="alert-box warn" style={{ marginBottom: 12 }}>{c.stage_reason}</div>}
      {!full && <div className="alert-box info" style={{ marginBottom: 12 }}>{tr("Partner view: your hospital received an offer from this donor. Identity, family and consent details are restricted to the donor hospital and the State.")}</div>}
      <Card pad>
        <Stepper stage={c.stage} />
        {c.cross_clamp_at && <p className="small muted" style={{ marginTop: 8 }}>{trn("Cross clamp {0} ({1})", { 0: fmtDateTime(c.cross_clamp_at), 1: fmtRelative(c.cross_clamp_at) })}</p>}
      </Card>
      <div style={{ height: 16 }} />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />

      {tab === 'overview' && <Overview c={c} canWrite={canWrite && !closed} reload={q.reload} />}
      {tab === 'braindeath' && full && <><BrainDeath c={c} reload={q.reload} /><div style={{ height: 16 }} /><ESignPanel caseId={id!} form="FORM_10" ready={!['ALERT', 'BRAIN_DEATH_TESTING'].includes(c.stage) && c.stage !== 'NOT_PROCEEDING'} notReadyText={tr("Available once both brain-stem death examinations are recorded and confirmed.")} /></>}
      {tab === 'consent' && full && <><Consent c={c} reload={q.reload} /><div style={{ height: 16 }} /><ESignPanel caseId={id!} form="FORM_8" ready={c.family?.decision === 'GRANTED' && !!c.family?.consenterPhone} notReadyText={c.family?.decision === 'GRANTED' ? tr("Add the mobile number of the person who gave consent to send them the form.") : tr("Available after the family’s consent is recorded.")} /></>}
      {tab === 'organs' && (
        <div className="stack">
          {full && c.stage === 'WORKUP' && (
            <Card title={tr("Preallocation checklist")} actions={canWrite && <button className="btn primary sm" disabled={busy || !c.checklist.ready} onClick={async () => { if (await run(() => api.post(`/cases/${id}/ready`), tr("Case moved to allocation"))) q.reload(); }}>{tr("Ready for allocation")}</button>}>
              <div className="stack" style={{ '--gap': '4px' } as React.CSSProperties}>
                {c.checklist.items.map((i: any) => (
                  <div key={i.key} className="row between small"><span>{trs(i.label)}</span><Badge tone={i.ok ? 'ok' : 'danger'}>{i.ok ? tr("Done") : tr("Missing")}</Badge></div>
                ))}
              </div>
            </Card>
          )}
          {full && canWrite && ['WORKUP', 'ALLOCATION'].includes(c.stage) && (
            <Card title={tr("List organs for allocation")}>
              <AddOrgans caseId={id} consented={[...(c.family?.organsConsented ?? []), ...(c.family?.tissuesConsented ?? [])]} onDone={q.reload} />
            </Card>
          )}
          {c.organs.length === 0 ? <Card><Empty>{tr("No organs listed yet. Organs are listed during donor workup after consent.")}</Empty></Card> : c.organs.map((o: any) => <OrganCard key={o.id} o={o} caseId={id} stage={c.stage} full={full} onChange={q.reload} />)}
        </div>
      )}
      {tab === 'documents' && full && (
        <Documents entityType="donor_case" entityId={id} required={['FORM_10_BRAIN_STEM_DEATH', 'FORM_8_FAMILY_CONSENT', ...(c.is_mlc ? ['POLICE_NOC'] : [])]} onChange={q.reload} />
      )}
      {tab === 'room' && <CaseRoom caseId={id} />}
      {tab === 'timeline' && full && <Timeline caseId={id} />}

      <Modal open={closeOpen} onClose={() => setCloseOpen(false)} title={tr("Close case")} footer={<><button className="btn" onClick={() => setCloseOpen(false)}>{tr("Cancel")}</button><button className="btn primary" disabled={busy || closeReason.trim().length < 3} onClick={doClose}>{tr("Close case")}</button></>}>
        <div className="stack">
          <Field label={tr("Outcome")}>
            <select className="input" value={closeOutcome} onChange={(e) => setCloseOutcome(e.target.value as 'CLOSED' | 'NOT_PROCEEDING')}>
              <option value="CLOSED">{tr("Completed — all organs placed / resolved")}</option>
              <option value="NOT_PROCEEDING">{tr("Not proceeding (medical unsuitability, cardiac arrest, etc.)")}</option>
            </select>
          </Field>
          <Field label={tr("Reason")}><textarea className="input" value={closeReason} onChange={(e) => setCloseReason(e.target.value)} /></Field>
        </div>
      </Modal>
      <Confirm open={clampOpen} onClose={() => setClampOpen(false)} onConfirm={doClamp} title={tr("Record aortic cross clamp")} confirmLabel={tr("Record cross clamp")} busy={busy}>
        <div className="stack">
          <p>{trn("This starts the cold ischaemia clock for every organ and moves accepted organs to {0}.", { 0: <strong>{tr("Retrieved")}</strong> })}</p>
          <Field label={tr("Cross clamp time")}><input className="input" type="datetime-local" value={clampAt} onChange={(e) => setClampAt(e.target.value)} /></Field>
        </div>
      </Confirm>
    </>
  );
}

// ---------------- Overview ----------------
function Overview({ c, canWrite, reload }: { c: any; canWrite: boolean; reload: () => void }) {
  const { can } = useAuth();
  const [edit, setEdit] = useState(false);
  const v = c.virology ?? {};
  const labs = c.labs ?? {};
  const cm = c.comorbidities ?? {};
  const canEdit = canWrite || (c.full && can('HLA_LAB'));
  return (
    <div className="grid cols-2">
      <Card title={tr("Donor clinical data")} actions={canEdit && <button className="btn sm" onClick={() => setEdit(true)}>{tr("Update")}</button>}>
        <KV
          items={[
            ...(c.full ? ([[tr("Name"), c.donor_name ?? '—'], [tr("Hospital ref"), <span className="mono">{c.patient_ref}</span>]] as [React.ReactNode, React.ReactNode][]) : []),
            [tr("Age / sex"), `${c.age} / ${c.sex}`],
            [tr("Blood group"), <strong>{c.blood_group ?? '—'}</strong>],
            [tr("Height / weight"), `${c.height_cm ?? '—'} cm / ${c.weight_kg ?? '—'} kg`],
            [tr("Cause of death"), c.cause_of_death],
            ['GCS', c.gcs ?? '—'],
            ['HLA (A · B · DR)', <span className="mono">{fmtHla(c.hla)}</span>],
            [tr("Virology"), ['hiv', 'hbsag', 'hcv', 'hbcab'].map((k) => `${k.toUpperCase()} ${v[k] ?? '?'}`).join(' · ')],
            [tr("Labs"), Object.keys(labs).length ? Object.entries(labs).map(([k, x]) => `${k}: ${x}`).join(' · ') : '—'],
            [tr("Comorbidities"), Object.entries(cm).filter(([, x]) => x).map(([k]) => title(k)).join(', ') || tr("None recorded")],
            [tr("Medicolegal"), c.is_mlc ? <>{tr("Yes · police clearance")}{" "}<Badge status={c.police_clearance} /></> : tr("No")],
          ]}
        />
      </Card>
      <div className="stack">
        {c.full && (
          <Card title={tr("Faith & family care")} className="accent">
            <CareSummary care={c.care_preferences} />
            <p className="faint" style={{ marginTop: 8 }}>{tr("Shown to coordinators to plan counselling, retrieval timing and body release. Never used in allocation.")}</p>
          </Card>
        )}
        {c.full && c.family?.decision && (
          <Card title={tr("Family consent")}>
            <KV items={[[tr("Decision"), <Badge status={c.family.decision} />], [tr("Consenter"), `${c.family.consenterName} (${c.family.relationship})`], [tr("Organs"), (c.family.organsConsented ?? []).map(title).join(', ') || '—'], [tr("Counsellor"), c.family.counsellorName ?? '—'], [tr("Recorded"), fmtDateTime(c.family.recordedAt)], [tr("Linked pledge"), c.pledge_id ? tr("Yes") : tr("No")]]} />
          </Card>
        )}
        <Card title={tr("Organs")}>
          {c.organs.length === 0 ? <span className="faint">{tr("None listed")}</span> : (
            <div className="stack" style={{ '--gap': '4px' } as React.CSSProperties}>
              {c.organs.map((o: any) => <div key={o.id} className="row between small"><span>{title(o.organ)}{o.laterality ? ` (${title(o.laterality)})` : ''}</span><Badge status={o.status} /></div>)}
            </div>
          )}
        </Card>
      </div>
      {edit && <ClinicalEditor c={c} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); }} />}
    </div>
  );
}

function ClinicalEditor({ c, onClose, onSaved }: { c: any; onClose: () => void; onSaved: () => void }) {
  const { busy, run } = useAction();
  const locked = c.stage === 'ALLOCATION';
  const [f, setF] = useState({
    bloodGroup: c.blood_group ?? '',
    heightCm: c.height_cm?.toString() ?? '',
    weightKg: c.weight_kg?.toString() ?? '',
    hla: hlaToText(c.hla),
    hiv: c.virology?.hiv ?? '', hbsag: c.virology?.hbsag ?? '', hcv: c.virology?.hcv ?? '', hbcab: c.virology?.hbcab ?? '',
    creatinine: c.labs?.creatinine?.toString() ?? '', bilirubin: c.labs?.bilirubin?.toString() ?? '', sodium: c.labs?.sodium?.toString() ?? '', sgpt: c.labs?.sgpt?.toString() ?? '', ejectionFraction: c.labs?.ejectionFraction?.toString() ?? '',
    diabetes: !!c.comorbidities?.diabetes, hypertension: !!c.comorbidities?.hypertension, smoker: !!c.comorbidities?.smoker, alcohol: !!c.comorbidities?.alcohol, malignancy: !!c.comorbidities?.malignancy,
    policeClearance: c.police_clearance === 'NOT_REQUIRED' ? '' : c.police_clearance,
  });
  const save = async () => {
    const labs: Record<string, number> = {};
    for (const k of ['creatinine', 'bilirubin', 'sodium', 'sgpt', 'ejectionFraction'] as const) {
      const n = num(f[k]);
      if (n !== undefined && !Number.isNaN(n)) labs[k] = n;
    }
    const virology: Record<string, string> = {};
    for (const k of ['hiv', 'hbsag', 'hcv', 'hbcab'] as const) if (f[k]) virology[k] = f[k];
    const hla = { A: parseHla(f.hla.A), B: parseHla(f.hla.B), DR: parseHla(f.hla.DR) };
    const body: any = {
      heightCm: num(f.heightCm), weightKg: num(f.weightKg), labs,
      comorbidities: { diabetes: f.diabetes, hypertension: f.hypertension, smoker: f.smoker, alcohol: f.alcohol, malignancy: f.malignancy },
    };
    if (!locked) {
      if (f.bloodGroup) body.bloodGroup = f.bloodGroup;
      if (hla.A.length || hla.B.length || hla.DR.length) body.hla = hla;
      if (Object.keys(virology).length) body.virology = virology;
    }
    if (c.is_mlc && f.policeClearance) body.policeClearance = f.policeClearance;
    const r = await run(() => api.patch(`/cases/${c.id}`, body), tr("Clinical data saved"));
    if (r) onSaved();
  };
  const vsel = (k: 'hiv' | 'hbsag' | 'hcv' | 'hbcab', label: string) => (
    <Field label={label}>
      <select className="input" disabled={locked} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}>
        <option value="">{tr("Pending")}</option><option value="NEG">{tr("Negative")}</option><option value="POS">{tr("Positive")}</option>
      </select>
    </Field>
  );
  return (
    <Modal open onClose={onClose} title={tr("Update donor clinical data")} wide footer={<><button className="btn" onClick={onClose}>{tr("Cancel")}</button><button className="btn primary" disabled={busy} onClick={save}>{tr("Save")}</button></>}>
      <div className="stack">
        {locked && <div className="alert-box warn small">{tr("Blood group, HLA and virology are locked once allocation has started. Contact the SOTTO to reopen.")}</div>}
        <div className="form-grid">
          <BloodSelect value={f.bloodGroup} onChange={(v) => setF({ ...f, bloodGroup: v })} allowEmpty />
          <Field label={tr("Height (cm)")}><input className="input" type="number" value={f.heightCm} onChange={(e) => setF({ ...f, heightCm: e.target.value })} /></Field>
          <Field label={tr("Weight (kg)")}><input className="input" type="number" value={f.weightKg} onChange={(e) => setF({ ...f, weightKg: e.target.value })} /></Field>
        </div>
        {!locked && <HlaFields value={f.hla} onChange={(h) => setF({ ...f, hla: h })} />}
        <div className="form-grid">
          {vsel('hiv', 'HIV')}{vsel('hbsag', 'HBsAg')}{vsel('hcv', 'HCV')}{vsel('hbcab', tr("Anti-HBc"))}
        </div>
        <div className="form-grid">
          <Field label={tr("Creatinine (mg/dL)")}><input className="input" type="number" step="0.01" value={f.creatinine} onChange={(e) => setF({ ...f, creatinine: e.target.value })} /></Field>
          <Field label={tr("Bilirubin (mg/dL)")}><input className="input" type="number" step="0.1" value={f.bilirubin} onChange={(e) => setF({ ...f, bilirubin: e.target.value })} /></Field>
          <Field label={tr("Sodium (mmol/L)")}><input className="input" type="number" value={f.sodium} onChange={(e) => setF({ ...f, sodium: e.target.value })} /></Field>
          <Field label="SGPT (U/L)"><input className="input" type="number" value={f.sgpt} onChange={(e) => setF({ ...f, sgpt: e.target.value })} /></Field>
          <Field label={tr("Ejection fraction (%)")}><input className="input" type="number" value={f.ejectionFraction} onChange={(e) => setF({ ...f, ejectionFraction: e.target.value })} /></Field>
        </div>
        <div className="row">
          {(['diabetes', 'hypertension', 'smoker', 'alcohol', 'malignancy'] as const).map((k) => (
            <label key={k} className="check"><input type="checkbox" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /> {title(k)}</label>
          ))}
        </div>
        {c.is_mlc && (
          <Field label={tr("Police / medicolegal clearance")}>
            <select className="input" value={f.policeClearance} onChange={(e) => setF({ ...f, policeClearance: e.target.value })}>
              <option value="PENDING">{tr("Pending")}</option><option value="GRANTED">{tr("Granted")}</option><option value="DENIED">{tr("Denied")}</option>
            </select>
          </Field>
        )}
      </div>
    </Modal>
  );
}

// ---------------- Brainstem death ----------------
const FINDINGS: [string, string][] = [
  ['preconditionsMet', tr("Preconditions met (known cause, no reversible causes: sedation, hypothermia, metabolic)")],
  ['pupilsFixed', tr("Pupils fixed and nonreactive to light")],
  ['cornealReflexAbsent', tr("Corneal reflexes absent")],
  ['oculocephalicAbsent', tr("Oculo-cephalic (doll's eye) reflex absent")],
  ['vestibuloOcularAbsent', tr("Vestibulo-ocular (cold caloric) reflex absent")],
  ['gagCoughAbsent', tr("Gag and cough reflexes absent")],
  ['motorResponseAbsent', tr("No motor response in cranial nerve distribution")],
  ['apnoeaTestPositive', tr("Apnoea test positive (no respiratory effort at target PaCO₂)")],
];
const POSITIONS: [('inCharge' | 'nominated' | 'neuro' | 'treating'), string][] = [
  ['inCharge', tr("RMP in charge of the hospital")],
  ['nominated', tr("RMP nominated from the approved panel")],
  ['neuro', tr("Neurologist / neurosurgeon (or nominated specialist)")],
  ['treating', tr("Treating doctor")],
];

function BrainDeath({ c, reload }: { c: any; reload: () => void }) {
  const { user, can } = useAuth();
  const { busy, run } = useAction();
  const dir = useAsync(() => api.get<{ id: string; name: string; designation: string | null; roles: string[] }[]>('/staff/directory'), []);
  const tests: any[] = c.tests ?? [];
  const nextTest = tests.length === 0 ? 1 : tests.length === 1 && tests[0].result === 'CONFIRMED' ? 2 : null;
  const [board, setBoard] = useState<Record<string, string>>({ inCharge: '', nominated: '', neuro: '', treating: user?.id ?? '' });
  const [findings, setFindings] = useState<Record<string, boolean>>(Object.fromEntries(FINDINGS.map(([k]) => [k, false])));
  const [paco2, setPaco2] = useState('');
  const [notes, setNotes] = useState('');
  const [at, setAt] = useState(toLocalInput());

  useEffect(() => {
    if (tests[0]?.board && nextTest === 2) {
      const b = tests[0].board as string[];
      if (b.length === 4) setBoard({ inCharge: b[0], nominated: b[1], neuro: b[2], treating: b[3] });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id, tests.length]);

  const eligible = (dir.data ?? []).filter((u) => !u.roles.includes('TRANSPLANT_SURGEON'));
  const t1 = tests.find((t) => t.test_no === 1);
  const earliest2 = t1 ? new Date(new Date(t1.performed_at).getTime() + 6 * 3600_000) : null;

  const submit = async () => {
    const body = {
      testNo: nextTest,
      performedAt: new Date(at).toISOString(),
      board,
      findings: { ...findings, paco2AtEnd: num(paco2), notes: notes || undefined },
    };
    const r = await run(() => api.post<{ result: string }>(`/cases/${c.id}/brain-death-tests`, body));
    if (r) reload();
  };

  return (
    <div className="grid cols-2">
      <Card title={tr("Tests recorded")}>
        {c.stage === 'ALERT' && (
          <div className="stack">
            <p className="muted">{tr("Begin the formal evaluation once preconditions are satisfied.")}</p>
            {can('ICU_PHYSICIAN', 'TRANSPLANT_COORDINATOR') && <button className="btn primary" disabled={busy} onClick={async () => { if (await run(() => api.post(`/cases/${c.id}/begin-testing`), tr("Brainstem death testing started"))) reload(); }}>{tr("Begin brainstem death testing")}</button>}
          </div>
        )}
        {tests.length === 0 ? (
          c.stage !== 'ALERT' && <Empty>{tr("No tests recorded yet.")}</Empty>
        ) : (
          <div className="stack">
            {tests.map((t) => (
              <div key={t.id ?? t.test_no} className="card pad">
                <div className="row between"><strong>{trn("Test {0}", { 0: t.test_no })}</strong><Badge status={t.result} /></div>
                <div className="small muted">{fmtDateTime(t.performed_at)}</div>
                {t.board_names && <div className="small" style={{ marginTop: 4 }}>{trn("Board: {0}", { 0: t.board_names.join(', ') })}</div>}
                {t.findings?.paco2AtEnd && <div className="faint">{trn("PaCO₂ at end of apnoea test: {0} mmHg", { 0: t.findings.paco2AtEnd })}</div>}
                {t.findings?.notes && <div className="faint">{t.findings.notes}</div>}
              </div>
            ))}
          </div>
        )}
        <div className="alert-box info small" style={{ marginTop: 12 }}>
          {trn("Form 10 requires a Board of four: the RMP in charge, a panel nominated RMP, a neurologist/neurosurgeon and the treating doctor. Members of the transplant team cannot serve. Test 2 must be at least {0} after test 1.", { 0: <strong>{tr("6 hours")}</strong> })}
        </div>
      </Card>
      {c.stage === 'BRAIN_DEATH_TESTING' && nextTest && (
        <Card title={tr("Record test {0}", nextTest)}>
          {!can('BRAIN_DEATH_BOARD') ? (
            <p className="muted">{tr("Only Board members can record a test. You can view results here.")}</p>
          ) : dir.loading ? (
            <Loading />
          ) : (
            <div className="stack">
              {nextTest === 2 && earliest2 && earliest2 > new Date() && <div className="alert-box warn small">{trn("Test 2 can be performed from {0}.", { 0: fmtDateTime(earliest2) })}</div>}
              <Field label={tr("Performed at")}><input className="input" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></Field>
              {POSITIONS.map(([k, label]) => (
                <Field key={k} label={label}>
                  <select className="input" value={board[k]} onChange={(e) => setBoard({ ...board, [k]: e.target.value })}>
                    <option value="">{tr("Select…")}</option>
                    {eligible.map((u) => <option key={u.id} value={u.id}>{u.name}{u.designation ? ` — ${u.designation}` : ''}</option>)}
                  </select>
                </Field>
              ))}
              <div className="stack" style={{ '--gap': '4px' } as React.CSSProperties}>
                <div className="label">{tr("Findings")}</div>
                {FINDINGS.map(([k, label]) => (
                  <label key={k} className="check"><input type="checkbox" checked={findings[k]} onChange={(e) => setFindings({ ...findings, [k]: e.target.checked })} /> {label}</label>
                ))}
              </div>
              <div className="form-grid">
                <Field label={tr("PaCO₂ at end of apnoea test (mmHg)")}><input className="input" type="number" value={paco2} onChange={(e) => setPaco2(e.target.value)} /></Field>
              </div>
              <Field label={tr("Notes")}><textarea className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
              <p className="faint">{tr("You must be one of the four Board members. If any finding is unchecked, the result is recorded as “not confirmed”.")}</p>
              <button className="btn primary" disabled={busy || Object.values(board).some((x) => !x)} onClick={submit}>{trn("Record test {0}", { 0: nextTest })}</button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

// ---------------- Consent ----------------
function Consent({ c, reload }: { c: any; reload: () => void }) {
  const { can } = useAuth();
  const { busy, run } = useAction();
  const [lookup, setLookup] = useState({ pledgeNo: '', phone: '' });
  const [pledge, setPledge] = useState<any>(null);
  const [f, setF] = useState({ decision: 'GRANTED' as 'GRANTED' | 'REFUSED', consenterName: '', consenterPhone: '', relationship: '', counsellorName: '', refusalReason: '' });
  const [organs, setOrgans] = useState<string[]>([]);
  const [care, setCare] = useState<CarePrefs>(c.care_preferences ?? {});

  if (c.family?.decision) {
    return (
      <Card title={tr("Family consent (Form 8)")}>
        <KV items={[[tr("Decision"), <Badge status={c.family.decision} />], [tr("Consenter"), `${c.family.consenterName} (${c.family.relationship})`], [tr("Organs consented"), (c.family.organsConsented ?? []).map(title).join(', ') || '—'], [tr("Counsellor"), c.family.counsellorName], [tr("Refusal reason"), c.family.refusalReason ?? '—'], [tr("Recorded"), fmtDateTime(c.family.recordedAt)]]} />
      </Card>
    );
  }
  if (c.stage !== 'FAMILY_CONSENT') return <Card><Empty>{tr("Family consent is sought after brainstem death has been certified (two confirmed tests).")}</Empty></Card>;
  if (!can('TRANSPLANT_COORDINATOR')) return <Card><Empty>{tr("Consent is recorded by the transplant coordinator.")}</Empty></Card>;

  const doLookup = async () => {
    const r = await run(() => api.get(`/cases/${c.id}/pledge-check${qs({ pledgeNo: lookup.pledgeNo || undefined, phone: lookup.phone || undefined })}`));
    if (r) {
      setPledge(r);
      if (r.organs) {
        setOrgans(r.organs.filter((o: string) => (ORGANS as readonly string[]).includes(o)));
        if (r.care_preferences) setCare({ ...care, ...r.care_preferences });
      }
    }
  };
  const submit = async () => {
    const body = {
      decision: f.decision,
      consenterName: f.consenterName,
      consenterPhone: f.consenterPhone || undefined,
      relationship: f.relationship,
      organsConsented: f.decision === 'GRANTED' ? organs : [],
      counsellorName: f.counsellorName,
      pledgeId: pledge?.id || undefined,
      refusalReason: f.decision === 'REFUSED' ? f.refusalReason || undefined : undefined,
      carePreferences: cleanCare(care),
    };
    const r = await run(() => api.post(`/cases/${c.id}/consent`, body), f.decision === 'GRANTED' ? tr("Consent recorded — proceed to donor workup") : tr("Refusal recorded; case will not proceed"));
    if (r) reload();
  };

  return (
    <div className="grid cols-2">
      <Card title={tr("1. Check the donor registry")}>
        <div className="stack">
          <p className="muted small">{tr("If the deceased pledged (Form 7), share it with the family. A pledge does not replace family consent.")}</p>
          <div className="form-grid">
            <Field label={tr("Pledge number")}><input className="input mono" value={lookup.pledgeNo} onChange={(e) => setLookup({ ...lookup, pledgeNo: e.target.value })} /></Field>
            <Field label={tr("or registered mobile")}><input className="input" value={lookup.phone} onChange={(e) => setLookup({ ...lookup, phone: e.target.value })} /></Field>
          </div>
          <button className="btn" disabled={busy || (!lookup.pledgeNo && !lookup.phone)} onClick={doLookup}>{tr("Look up pledge")}</button>
          {pledge && (pledge.found === false ? <div className="alert-box warn small">{tr("No active pledge found.")}</div> : (
            <div className="alert-box ok small">
              {trn("Active pledge {0} by {1}: {2}.", { 0: <span className="mono">{pledge.pledge_no}</span>, 1: pledge.name, 2: [...(pledge.organs ?? []), ...(pledge.tissues ?? [])].map(title).join(', ') })}
              {pledge.nominees?.length > 0 && <>{" "}{tr("Nominee:")}{" "}{pledge.nominees.map((n: any) => `${n.name} (${n.relationship})`).join(', ')}.</>}
            </div>
          ))}
        </div>
      </Card>
      <Card title={tr("2. Record the family's decision (Form 8)")}>
        <div className="stack">
          <div className="lang-switch" role="group" aria-label={tr("Decision")}>
            <button aria-pressed={f.decision === 'GRANTED'} onClick={() => setF({ ...f, decision: 'GRANTED' })}>{tr("Consent granted")}</button>
            <button aria-pressed={f.decision === 'REFUSED'} onClick={() => setF({ ...f, decision: 'REFUSED' })}>{tr("Declined")}</button>
          </div>
          <div className="form-grid">
            <Field label={tr("Person giving consent")}><input className="input" value={f.consenterName} onChange={(e) => setF({ ...f, consenterName: e.target.value })} /></Field>
            <Field label={tr("Family mobile (optional)")} hint={tr("Lets the family sign in to see updates and letters your hospital approves")}><input className="input" inputMode="numeric" maxLength={10} value={f.consenterPhone} onChange={(e) => setF({ ...f, consenterPhone: e.target.value.replace(/\D/g, '') })} /></Field>
            <Field label={tr("Relationship")}><input className="input" value={f.relationship} onChange={(e) => setF({ ...f, relationship: e.target.value })} /></Field>
            <Field label={tr("Grief counsellor")}><input className="input" value={f.counsellorName} onChange={(e) => setF({ ...f, counsellorName: e.target.value })} /></Field>
          </div>
          {f.decision === 'GRANTED' ? (
            <Field label={tr("Organs consented")}>
              <div className="chips">
                {ORGANS.map((o) => (
                  <button key={o} type="button" className="chip" aria-pressed={organs.includes(o)} onClick={() => setOrgans(organs.includes(o) ? organs.filter((x) => x !== o) : [...organs, o])}>{title(o)}</button>
                ))}
              </div>
            </Field>
          ) : (
            <Field label={tr("Reason (optional, for service improvement)")}><textarea className="input" value={f.refusalReason} onChange={(e) => setF({ ...f, refusalReason: e.target.value })} /></Field>
          )}
          <details open>
            <summary className="label" style={{ cursor: 'pointer' }}>{tr("Faith & last rites preferences")}</summary>
            <div style={{ marginTop: 8 }}><CarePrefsFields value={care} onChange={setCare} /></div>
          </details>
          <button className="btn primary" disabled={busy || !f.consenterName || !f.relationship || !f.counsellorName || (f.decision === 'GRANTED' && organs.length === 0)} onClick={submit}>{tr("Record decision")}</button>
        </div>
      </Card>
    </div>
  );
}

// ---------------- Case room ----------------
function CaseRoom({ caseId }: { caseId: string }) {
  const q = useAsync(() => api.get<any[]>(`/cases/${caseId}/messages`), [caseId]);
  useLiveRefresh(q.reload, 'case', caseId);
  const [body, setBody] = useState('');
  const { busy, run } = useAction();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [q.data?.length]);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    if (await run(() => api.post(`/cases/${caseId}/messages`, { body }))) {
      setBody('');
      q.reload();
    }
  };
  return (
    <Card title={tr("Case room")} actions={<span className="faint">{tr("Shared with every hospital on this case and the State")}</span>}>
      {q.loading ? <Loading /> : q.error ? <ErrorBox error={q.error} onRetry={q.reload} /> : (
        <div className="chat">
          {q.data!.length === 0 && <Empty>{tr("No messages yet.")}</Empty>}
          {q.data!.map((m) => (
            <div key={m.id} className="msg">
              <div className="row between small"><strong>{m.author}</strong><span className="faint">{m.org} · {fmtDateTime(m.created_at)}</span></div>
              <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
            </div>
          ))}
          <div ref={end} />
        </div>
      )}
      <form className="row" onSubmit={send} style={{ marginTop: 12 }}>
        <input className="input grow" aria-label={tr("Message")} placeholder={tr("Message all teams on this case…")} value={body} maxLength={2000} onChange={(e) => setBody(e.target.value)} />
        <button className="btn primary" disabled={busy || !body.trim()}>{tr("Send")}</button>
      </form>
    </Card>
  );
}

// ---------------- Timeline ----------------
function Timeline({ caseId }: { caseId: string }) {
  const q = useAsync(() => api.get<any[]>(`/cases/${caseId}/timeline`), [caseId]);
  useLiveRefresh(q.reload, 'case', caseId);
  if (q.loading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} onRetry={q.reload} />;
  return (
    <Card title={tr("Audit timeline")} actions={<Link className="btn sm" to={`/staff/admin/audit`}>{tr("Full audit log")}</Link>}>
      {q.data!.length === 0 ? <Empty>{tr("No events.")}</Empty> : (
        <ul className="timeline">
          {q.data!.map((e) => (
            <li key={e.seq}>
              <div className="row between"><strong className="small">{title(e.action.replace(/\./g, ' · '))}</strong><span className="faint">{fmtDateTime(e.ts)}</span></div>
              <div className="faint">{e.actor ?? tr("System")}{e.org ? ` · ${e.org}` : ''} · #{e.seq}</div>
              {e.data && Object.keys(e.data).length > 0 && <div className="faint mono" style={{ wordBreak: 'break-word' }}>{JSON.stringify(e.data).slice(0, 220)}</div>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
