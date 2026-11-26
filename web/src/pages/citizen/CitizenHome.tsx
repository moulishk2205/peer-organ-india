import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CitizenLayout } from '../../components/CitizenLayout';
import { JourneyPath, OrganIcon, type JourneyStep } from '../../components/brand';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { tr, trn, trs } from '../../lib/i18n';
import { ORGANS, TISSUES, fmtDate, fmtRelative, title } from '../../lib/format';
import { Badge, Confirm, ErrorBox, Field, Loading, useAction, useAsync } from '../../components/ui';
import { Drop, HandHeart, SealCheck, ShieldWarning, UserCircle, Warning } from '@phosphor-icons/react';
import { BloodTab } from '../blood/BloodCitizen';
import { Impact } from './Impact';
import { ProfileTab } from './ProfileTab';

type Care = { faith?: string; faithCounsellor?: boolean; bodyReleaseUrgency?: 'STANDARD' | 'SAME_DAY' | 'BEFORE_SUNSET'; lastRitesNotes?: string; language?: string };
type Update = { id: string; kind: 'INFO' | 'ACTION' | 'MILESTONE' | 'URGENT'; title: string; body: string; published_at: string };
type Overview = { roles: string[]; pledge: any; patient: any[]; living: any[]; family: any[] };
const FAITHS = ['', 'Hindu', 'Muslim', 'Christian', 'Sikh', 'Jain', 'Buddhist', 'Parsi', 'Other', 'Prefer not to say'];

// ------------------------------------------------------------------ shared pieces
function Feed({ updates, empty }: { updates: Update[]; empty: string }) {
  return (
    <div className="pcard stack">
      <div className="row between">
        <h3>{tr("From your hospital")}</h3>
        <span className="faint">{tr("Only information your hospital has chosen to share")}</span>
      </div>
      {updates.length === 0 ? <p className="muted">{empty}</p> : (
        <div className="feed">
          {updates.map((u) => (
            <article key={u.id} className={`feed-item ${u.kind}`}>
              <div className="row between"><h4>{u.kind === 'URGENT' && <Warning size={16} weight="bold" color="#f2766b" aria-label={tr("Urgent")} />}{u.title}</h4><span className="faint">{fmtRelative(u.published_at)}</span></div>
              <p>{u.body}</p>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

function HospitalCard({ h, label = tr("Your transplant hospital") }: { h: { name: string; phone?: string; city?: string }; label?: string }) {
  return (
    <div className="pcard">
      <div className="faint">{label}</div>
      <div style={{ color: 'var(--text)', fontWeight: 600, marginTop: 4 }}>{h.name}</div>
      {h.city && <div className="faint">{h.city}</div>}
      {h.phone && <a className="btn sm" style={{ marginTop: 8 }} href={`tel:${h.phone}`}>{trn("Call coordinator · {0}", { 0: h.phone })}</a>}
    </div>
  );
}

function Checklist({ titleText, items }: { titleText: string; items: string[] }) {
  return (
    <div className="pcard">
      <h3 style={{ marginBottom: 8 }}>{titleText}</h3>
      <ul className="check-list">{items.map((i) => <li key={i}>{trs(i)}</li>)}</ul>
    </div>
  );
}

// ------------------------------------------------------------------ identity & pledge
function CareFields({ value, onChange }: { value: Care; onChange: (v: Care) => void }) {
  return (
    <div className="stack">
      <p className="faint">{tr("Used only for counselling, last rites and hospital care — for example arranging a faith counsellor or releasing the body in time for funeral rites. These preferences are never visible to, or used in, organ allocation.")}</p>
      <div className="form-grid">
        <Field label={tr("Faith (optional)")}>
          <select className="input" value={value.faith ?? ''} onChange={(e) => onChange({ ...value, faith: e.target.value || undefined })}>{FAITHS.map((f) => <option key={f} value={f}>{f ? tr(f) : '—'}</option>)}</select>
        </Field>
        <Field label={tr("Timing for last rites")}>
          <select className="input" value={value.bodyReleaseUrgency ?? 'STANDARD'} onChange={(e) => onChange({ ...value, bodyReleaseUrgency: e.target.value as Care['bodyReleaseUrgency'] })}>
            <option value="STANDARD">{tr("No specific requirement")}</option><option value="SAME_DAY">{tr("Release body the same day")}</option><option value="BEFORE_SUNSET">{tr("Release body before sunset")}</option>
          </select>
        </Field>
        <Field label={tr("Preferred language")}>
          <select className="input" value={value.language ?? ''} onChange={(e) => onChange({ ...value, language: e.target.value || undefined })}>
            <option value="">—</option><option value="ta">{tr("Tamil")}</option><option value="hi">{tr("Hindi")}</option><option value="en">{tr("English")}</option><option value="te">{tr("Telugu")}</option><option value="kn">{tr("Kannada")}</option><option value="ml">{tr("Malayalam")}</option>
          </select>
        </Field>
      </div>
      <label className="check"><input type="checkbox" checked={!!value.faithCounsellor} onChange={(e) => onChange({ ...value, faithCounsellor: e.target.checked })} />{" "}{tr("Please arrange a counsellor of my faith for my family")}</label>
      <Field label={tr("Notes for the hospital (rituals, family wishes)")}><textarea className="input" maxLength={500} value={value.lastRitesNotes ?? ''} onChange={(e) => onChange({ ...value, lastRitesNotes: e.target.value })} /></Field>
    </div>
  );
}

export function Kyc({ onDone }: { onDone: () => void }) {
  const { user, setUser } = useAuth();
  const [f, setF] = useState({ name: user?.name === 'Citizen' ? '' : user?.name ?? '', dob: '', sex: 'F', district: '', method: 'aadhaar', aadhaar: '', abha: '', consent: false });
  const { busy, run } = useAction();
  const submit = async () => {
    const r = await run(() => api.post('/auth/citizen/kyc', { name: f.name, dob: f.dob, sex: f.sex, district: f.district || undefined, aadhaar: f.method === 'aadhaar' ? f.aadhaar : undefined, abha: f.method === 'abha' ? f.abha : undefined, consent: f.consent }), tr("Identity verified"));
    if (r) { setUser(r.user); onDone(); }
  };
  return (
    <div className="pcard stack">
      <h3>{tr("Verify your identity")}</h3>
      <p className="faint">{tr("Aadhaar or ABHA verification protects your pledge from misuse. We never store your Aadhaar number — only the last 4 digits.")}</p>
      <div className="form-grid">
        <Field label={tr("Full name (as in Aadhaar)")}><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={tr("Date of birth")}><input className="input" type="date" value={f.dob} onChange={(e) => setF({ ...f, dob: e.target.value })} /></Field>
        <Field label={tr("Sex")}><select className="input" value={f.sex} onChange={(e) => setF({ ...f, sex: e.target.value })}><option value="F">{tr("Female")}</option><option value="M">{tr("Male")}</option><option value="O">{tr("Other")}</option></select></Field>
        <Field label={tr("District")}><input className="input" value={f.district} onChange={(e) => setF({ ...f, district: e.target.value })} /></Field>
      </div>
      <div className="row">
        <label className="check"><input type="radio" checked={f.method === 'aadhaar'} onChange={() => setF({ ...f, method: 'aadhaar' })} />{" "}{tr("Aadhaar")}</label>
        <label className="check"><input type="radio" checked={f.method === 'abha'} onChange={() => setF({ ...f, method: 'abha' })} />{" "}{tr("ABHA number")}</label>
      </div>
      {f.method === 'aadhaar' ? (
        <Field label={tr("Aadhaar number")} hint={tr("Demo: try 345678901238, 456789012341 or 567890123458 (valid checksums)")}><input className="input mono" inputMode="numeric" maxLength={12} value={f.aadhaar} onChange={(e) => setF({ ...f, aadhaar: e.target.value.replace(/\D/g, '') })} /></Field>
      ) : (
        <Field label={tr("ABHA number")} hint={tr("Format 91-1234-5678-9012")}><input className="input mono" value={f.abha} onChange={(e) => setF({ ...f, abha: e.target.value })} /></Field>
      )}
      <label className="check"><input type="checkbox" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} />{" "}{tr("I consent to eKYC verification for the purpose of organ donation registration (DPDP Act, 2023).")}</label>
      <button className="btn primary" disabled={busy || !f.consent || !f.name || !f.dob} onClick={submit}>{tr("Verify")}</button>
    </div>
  );
}

function DonorCard({ p, name }: { p: any; name: string }) {
  const items = [...p.organs, ...p.tissues];
  const share = async () => {
    const text = tr("I have pledged to donate my organs (pledge {0}). If something happens to me, please honour my wish and say yes to donation. Verify: {1}/verify/{2}", p.pledge_no, location.origin, p.pledge_no);
    if (navigator.share) await navigator.share({ title: 'My organ donation pledge', text }).catch(() => {});
    else window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  };
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="donor-card">
        <div className="row between">
          <span className="mono" style={{ fontSize: 12, letterSpacing: '0.18em', color: '#9b9b9b' }}>{tr("ORGAN & TISSUE DONOR")}</span>
          <span className="row caption-3" style={{ gap: 4, color: '#4fe0c0' }}><SealCheck size={16} weight="fill" aria-hidden />{tr("Active")}</span>
        </div>
        <div style={{ fontFamily: 'var(--font)', fontSize: 30, marginTop: 8 }}>{name}</div>
        <div className="no">{p.pledge_no}</div>
        <div className="organs">{items.map((o: string) => <span key={o}><OrganIcon organ={o} size={16} />{title(o)}</span>)}</div>
        <div className="faint" style={{ marginTop: 12 }}>{trn("Pledged {0} · Form 7, THOTA 1994", { 0: fmtDate(p.created_at) })}</div>
      </div>
      <div className="row">
        <a className="btn primary" href="/api/pledges/certificate.pdf">{tr("Download certificate")}</a>
        <button className="btn" onClick={share}>{tr("Tell my family")}</button>
        <a className="btn" href={`/verify/${p.pledge_no}`} target="_blank" rel="noreferrer">{tr("Public verification")}</a>
      </div>
    </div>
  );
}

function PledgeTab({ onChanged }: { onChanged: () => void }) {
  const { user, refresh } = useAuth();
  const p = useAsync(() => api.get('/pledges/mine'), []);
  const [organs, setOrgans] = useState<string[]>([]);
  const [tissues, setTissues] = useState<string[]>([]);
  const [nominee, setNominee] = useState({ name: '', relationship: '', phone: '' });
  const [care, setCare] = useState<Care>({});
  const [decl, setDecl] = useState(false);
  const [edit, setEdit] = useState(false);
  const [revoke, setRevoke] = useState(false);
  const { busy, run } = useAction();
  const active = p.data && p.data.status === 'ACTIVE' ? p.data : null;

  useEffect(() => {
    if (active) {
      setOrgans(active.organs); setTissues(active.tissues); setNominee(active.nominees[0] ?? { name: '', relationship: '', phone: '' }); setCare(active.care_preferences ?? {});
    }
  }, [p.data]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!user?.identity_verified_at) return <Kyc onDone={refresh} />;
  if (p.loading) return <Loading />;
  const toggle = (list: string[], set: (v: string[]) => void, v: string) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const save = async () => {
    const r = await run(() => api.post('/pledges', { organs, tissues, nominees: [nominee], carePreferences: Object.fromEntries(Object.entries(care).filter(([, v]) => v !== '' && v !== undefined)), declaration: decl }), tr("Pledge saved. Thank you."));
    if (r) { setDecl(false); setEdit(false); await p.reload(); onChanged(); }
  };
  const journey: JourneyStep[] = [
    { label: tr("Pledge registered"), state: active ? 'done' : 'current' },
    { label: tr("Family informed"), state: active ? (active.nominees?.length ? 'done' : 'current') : 'todo', note: active?.nominees?.[0] ? active.nominees[0].name : undefined },
    { label: tr("Family consent at the time"), state: 'todo', note: tr("Form 8") },
    { label: tr("Your gift"), state: 'todo' },
  ];
  const form = (
    <div className="pcard stack">
      <h3>{active ? tr("Update your pledge") : tr("Your pledge")}</h3>
      <div className="field"><label>{tr("Organs")}</label>
        <div className="chips">{ORGANS.filter((o) => o !== 'CORNEA').map((o) => <button key={o} type="button" className="chip" aria-pressed={organs.includes(o)} onClick={() => toggle(organs, setOrgans, o)}><OrganIcon organ={o} size={14} /> {title(o)}</button>)}</div>
      </div>
      <div className="field"><label>{tr("Tissues")}</label>
        <div className="chips">{TISSUES.map((o) => <button key={o} type="button" className="chip" aria-pressed={tissues.includes(o) || (o === 'CORNEA' && organs.includes('CORNEA'))} onClick={() => (o === 'CORNEA' ? toggle(organs, setOrgans, 'CORNEA') : toggle(tissues, setTissues, o))}><OrganIcon organ={o} size={14} /> {title(o)}</button>)}</div>
      </div>
      <h4 className="cz-h4">{tr("Family member to inform")}</h4>
      <div className="form-grid">
        <Field label={tr("Name")}><input className="input" value={nominee.name} onChange={(e) => setNominee({ ...nominee, name: e.target.value })} /></Field>
        <Field label={tr("Relationship")}><input className="input" value={nominee.relationship} onChange={(e) => setNominee({ ...nominee, relationship: e.target.value })} /></Field>
        <Field label={tr("Mobile")}><input className="input" inputMode="numeric" maxLength={10} value={nominee.phone} onChange={(e) => setNominee({ ...nominee, phone: e.target.value.replace(/\D/g, '') })} /></Field>
      </div>
      <h4 className="cz-h4">{tr("Faith & family care preferences")}</h4>
      <CareFields value={care} onChange={setCare} />
      <label className="check" style={{ alignItems: 'flex-start' }}><input type="checkbox" checked={decl} onChange={(e) => setDecl(e.target.checked)} style={{ marginTop: 2 }} /> <span className="small">{tr("I make this pledge voluntarily, without any payment, under the Transplantation of Human Organs and Tissues Act. I understand my family will be consulted at the time of donation and that I can revoke this pledge at any time.")}</span></label>
      <div className="row">
        <button className="btn primary lg" disabled={busy || !decl || organs.length + tissues.length === 0 || !nominee.name || nominee.phone.length !== 10} onClick={save}>{tr("Save pledge")}</button>
        {active && <button className="btn" onClick={() => setEdit(false)}>{tr("Cancel")}</button>}
      </div>
    </div>
  );
  return (
    <div className="stack" style={{ gap: 16 }}>
      {active ? (
        <>
          <div className="grid cols-2" style={{ alignItems: 'start' }}>
            <DonorCard p={active} name={user.name} />
            <div className="stack" style={{ gap: 12 }}>
              <div className="pcard">
                <h3 style={{ marginBottom: 12 }}>{tr("What happens next")}</h3>
                <JourneyPath steps={journey} compact />
                <p className="faint" style={{ marginTop: 12 }}>{tr("Your pledge records your wish. At the time of death, doctors certify brainstem death twice and speak with your family — their consent (Form 8) is what makes donation happen. That is why telling them matters most.")}</p>
              </div>
              <div className="pcard">
                <h3>{tr("Your care wishes on record")}</h3>
                <p className="faint" style={{ marginTop: 4 }}>
                  {active.care_preferences?.faith ? `${active.care_preferences.faith} · ` : ''}
                  {active.care_preferences?.faithCounsellor ? tr("faith counsellor requested · ") : ''}
                  {active.care_preferences?.bodyReleaseUrgency === 'BEFORE_SUNSET' ? tr("release before sunset") : active.care_preferences?.bodyReleaseUrgency === 'SAME_DAY' ? tr("release the same day") : tr("no specific timing")}
                </p>
                <p className="faint">{tr("Used only for counselling and last rites — never in allocation.")}</p>
              </div>
            </div>
          </div>
          {edit ? form : (
            <div className="row">
              <button className="btn" onClick={() => setEdit(true)}>{tr("Edit organs, family or care wishes")}</button>
              <button className="btn ghost" onClick={() => setRevoke(true)}>{tr("Revoke pledge")}</button>
            </div>
          )}
        </>
      ) : form}
      <Confirm open={revoke} onClose={() => setRevoke(false)} onConfirm={async () => { await run(() => api.post('/pledges/revoke', {}), tr("Pledge revoked")); setRevoke(false); await p.reload(); onChanged(); }} title={tr("Revoke your pledge?")} danger confirmLabel={tr("Revoke")} busy={busy}>
        <p>{tr("Your pledge will be marked as revoked immediately. You can pledge again at any time.")}</p>
      </Confirm>
    </div>
  );
}

// ------------------------------------------------------------------ patient
function PatientTab({ r }: { r: any }) {
  const letters = useAsync(() => api.get<any[]>('/patient/letters'), []);
  const [letter, setLetter] = useState('');
  const { busy, run } = useAction();
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="pcard">
        <div className="row between">
          <div className="row" style={{ gap: 8 }}><OrganIcon organ={r.organ} size={28} /><div><h3 style={{ margin: 0 }}>{trn("{0} transplant", { 0: title(r.organ) })}</h3><span className="mono faint">{r.registryId}</span></div></div>
          <Badge status={r.status} />
        </div>
        <div style={{ marginTop: 16 }}><JourneyPath steps={r.journey} /></div>
        {r.statusReason && <p className="faint" style={{ marginTop: 8 }}>{r.statusReason}</p>}
      </div>
      <div className="grid cols-3">
        {r.status === 'TRANSPLANTED' ? (
          <div className="pcard"><div className="faint">{tr("Next checkup")}</div><div className="stat-num" style={{ fontSize: 30 }}>{r.nextFollowUpDay ? tr("Day {0}", r.nextFollowUpDay) : tr("Annual")}</div><div className="faint">{trn("{0} follow ups recorded", { 0: r.outcomes.length })}</div></div>
        ) : (
          <div className="pcard"><div className="faint">{tr("Waiting time")}</div><div className="stat-num" style={{ fontSize: 30 }}>{r.waitingYears}{" "}{tr("y")}</div><div className="faint">{trn("Listed {0}", { 0: fmtDate(r.listingDate) })}</div></div>
        )}
        <HospitalCard h={r.hospital} />
        <div className="pcard"><div className="faint">{tr("Your privacy & fairness")}</div><p style={{ marginTop: 4 }}>{tr("For everyone's safety you will never see donor details or your rank. Allocation follows the state policy, which is published.")}</p></div>
      </div>
      <Feed updates={r.updates} empty={tr("No updates yet. Your hospital will post here — and send you an SMS — when there is news for you.")} />
      <Checklist titleText={r.status === 'TRANSPLANTED' ? tr("Looking after your new organ") : tr("While you wait")} items={r.checklist} />
      {r.status === 'TRANSPLANTED' && (
        <div className="pcard stack">
          <h3>{tr("Write to your donor's family")}</h3>
          <p className="faint">{tr("Letters are anonymous. A coordinator reviews them to protect both families' privacy before they are shared.")}</p>
          <textarea className="input" rows={5} maxLength={3000} value={letter} onChange={(e) => setLetter(e.target.value)} placeholder={tr("Dear donor family…")} />
          <button className="btn primary" disabled={busy || letter.length < 20} onClick={async () => { const x = await run(() => api.post('/patient/letters', { recipientId: r.id, body: letter }), tr("Letter submitted for review")); if (x) { setLetter(''); await letters.reload(); } }}>{tr("Submit")}</button>
          {letters.data?.filter((l) => l.recipient_id === r.id).map((l) => <div key={l.id} className="row small"><Badge status={l.status} /> <span className="faint">{fmtDate(l.created_at)}</span> {l.moderation_note && <span className="faint">— {l.moderation_note}</span>}</div>)}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ living donor
function LivingTab({ p }: { p: any }) {
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="pcard">
        <div className="row between">
          <div className="row" style={{ gap: 8 }}><OrganIcon organ={p.organ} size={28} /><div><h3 style={{ margin: 0 }}>{trn("Living {0} donation", { 0: title(p.organ).toLowerCase() })}</h3><span className="mono faint">{trn("{0} · you are the recipient’s {1}", { 0: p.pairNo, 1: p.relationship.toLowerCase() })}</span></div></div>
          <Badge status={p.status} />
        </div>
        <div style={{ marginTop: 16 }}><JourneyPath steps={p.journey} /></div>
        {p.inExchange && <p className="faint" style={{ marginTop: 8 }}>{tr("You are part of the State paired exchange: your kidney goes to a compatible stranger while your relative receives one from another donor, in surgeries on the same day. Identities stay confidential on all sides.")}</p>}
      </div>
      <div className="grid cols-3">
        <div className="pcard">
          <div className="faint">{tr("Authorisation Committee")}</div>
          {p.hearing ? (
            <>
              <div style={{ color: 'var(--text)', fontWeight: 600, marginTop: 4 }}>{p.hearing.decision ? title(p.hearing.decision) : fmtDate(p.hearing.scheduledAt)}</div>
              <div className="faint">{p.hearing.decision ? tr("Decision recorded") : p.hearing.venue}</div>
            </>
          ) : <div className="muted" style={{ marginTop: 4 }}>{tr("Scheduled after your documents are verified")}</div>}
        </div>
        <HospitalCard h={p.hospital} />
        <div className="pcard">
          <div className="faint">{tr("Your documents")}</div>
          {p.documents.map((d: any) => <div key={trs(d.label)} className="doc-row"><span>{d.label.replace(/^Form \d+ — /, '')}</span><Badge status={d.status === 'MISSING' ? 'PENDING' : d.status} /></div>)}
        </div>
      </div>
      <Feed updates={p.updates} empty={tr("No updates yet. Your hospital will post here when there is news.")} />
      <div className="grid cols-2">
        <Checklist titleText={tr("Your rights")} items={p.rights} />
        <Checklist titleText={p.status === 'TRANSPLANTED' ? tr("Your health after donation") : tr("Before your surgery")} items={p.checklist} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ donor family
function FamilyTab({ f }: { f: any }) {
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="pcard" style={{ textAlign: 'center', padding: 24 }}>
        <div className="section-kicker">{tr("With gratitude")}</div>
        <div className="letter" style={{ fontStyle: 'normal' }}>{tr("Your family said yes on the hardest day.")}</div>
        <div className="row" style={{ justifyContent: 'center', gap: 12, marginTop: 16 }}>
          {f.organsConsented.map((o: string) => <span key={o} className="row faint" style={{ gap: 4 }}><OrganIcon organ={o} size={20} />{title(o)}</span>)}
        </div>
        <p className="faint" style={{ marginTop: 12 }}>{trn("Donation at {0} · {1}", { 0: f.hospital.name, 1: fmtDate(f.date) })}</p>
      </div>
      <Feed updates={f.updates} empty={tr("The hospital will share news here, with your permission, when your loved one’s gift has helped someone.")} />
      <div className="pcard stack">
        <h3>{tr("Letters from recipients")}</h3>
        {f.letters.length === 0 ? <p className="muted">{tr("No letters yet. Recipients may write anonymously; every letter is reviewed by the hospital before it reaches you.")}</p> : f.letters.map((l: any) => (
          <figure key={l.id} style={{ margin: 0 }}>
            <blockquote className="letter" style={{ margin: 0 }}>“{l.body}”</blockquote>
            <figcaption className="faint" style={{ marginTop: 8 }}>{trn("An anonymous recipient · shared {0}", { 0: fmtDate(l.moderated_at) })}</figcaption>
          </figure>
        ))}
      </div>
      <div className="grid cols-2">
        <Checklist titleText={tr("Support for your family")} items={f.support} />
        <HospitalCard h={f.hospital} label={tr("Donor hospital")} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ page
const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? tr("Good morning") : h < 17 ? tr("Good afternoon") : tr("Good evening");
};

function Hero({ d, go }: { d: Overview | null; go: (tab: string) => void }) {
  const { user } = useAuth();
  const blood = useAsync(() => api.get<any>('/blood/me'), []);
  if (!user) return null;
  const initials = user.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const chips: { key: string; tone: string; icon: React.ReactNode; text: string }[] = [];
  d?.patient.forEach((r) => chips.push({ key: `patient:${r.id}`, tone: r.status === 'TRANSPLANTED' ? 'ok' : 'info', icon: <OrganIcon organ={r.organ} size={16} />, text: r.status === 'TRANSPLANTED' ? tr('{0} transplant done', title(r.organ)) : tr("Waiting for a {0}", title(r.organ).toLowerCase()) }));
  d?.living.forEach((p) => chips.push({ key: `living:${p.id}`, tone: 'info', icon: <OrganIcon organ={p.organ} size={16} />, text: tr("Living donation: {0}", title(p.status).toLowerCase()) }));
  d?.family.forEach((f) => chips.push({ key: `family:${f.id}`, tone: 'gold', icon: <HandHeart size={16} weight="fill" />, text: tr("Your family’s gift") }));
  chips.push(d?.pledge?.status === 'ACTIVE'
    ? { key: 'pledge', tone: 'ok', icon: <SealCheck size={16} weight="fill" />, text: tr("Organ pledge active") }
    : { key: 'pledge', tone: 'muted', icon: <HandHeart size={16} />, text: tr("No organ pledge yet") });
  const b = blood.data;
  chips.push(b?.registered
    ? { key: 'blood', tone: b.eligibility.eligible ? 'red' : 'muted', icon: <Drop size={16} weight="fill" />, text: tr("{0} donor · {1}", b.donor.bloodGroup.replace(/^Oh/, 'Bombay '), b.eligibility.eligible ? tr('can donate now') : b.eligibility.permanent ? tr('not eligible') : tr('from {0}', fmtDate(b.eligibility.nextEligibleDate))) }
    : { key: 'blood', tone: 'muted', icon: <Drop size={16} />, text: tr("Not a blood donor yet") });
  return (
    <section className="cz-hero">
      <div className="cz-hero-id">
        <div className="cz-avatar" aria-hidden>{initials || '?'}</div>
        <div>
          <div className="faint small">{greeting()}</div>
          <h1>{user.name}</h1>
          <div className="cz-hero-meta">
            {user.identity_verified_at
              ? <span className="cz-verified"><SealCheck size={14} weight="fill" aria-hidden />{" "}{tr("Identity verified")}</span>
              : <button className="cz-verify" onClick={() => go('profile')}><ShieldWarning size={14} weight="fill" aria-hidden />{" "}{tr("Verify your identity")}</button>}
            <span className="faint mono">+91 {user.phone}</span>
          </div>
        </div>
      </div>
      <div className="cz-status" aria-label={tr("Your status")}>
        {chips.map((c) => (
          <button key={c.key + c.text} className={`cz-status-chip ${c.tone}`} onClick={() => go(c.key)}>{c.icon}<span>{trs(c.text)}</span></button>
        ))}
      </div>
    </section>
  );
}

export default function CitizenHome() {
  const { user, refresh } = useAuth();
  const ov = useAsync(() => api.get<Overview>('/patient/overview'), []);
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab');
  const go = (key: string) => setParams(key ? { tab: key } : {});

  if (!user) return <Loading />;
  const d = ov.data;
  const tabs: { key: string; label: string; icon: React.ReactNode }[] = [];
  d?.patient.forEach((r) => tabs.push({ key: `patient:${r.id}`, label: tr("My {0} journey", title(r.organ).toLowerCase()), icon: <OrganIcon organ={r.organ} size={16} /> }));
  d?.living.forEach((p) => tabs.push({ key: `living:${p.id}`, label: tr("My living donation"), icon: <OrganIcon organ={p.organ} size={16} /> }));
  d?.family.forEach((f) => tabs.push({ key: `family:${f.id}`, label: tr("Our family’s gift"), icon: <OrganIcon organ="HEART" size={16} /> }));
  tabs.push({ key: 'pledge', label: d?.pledge?.status === 'ACTIVE' ? tr("My donor card") : tr("Pledge to donate"), icon: <OrganIcon organ="HEART_VALVES" size={16} /> });
  tabs.push({ key: 'blood', label: tr("Blood donation"), icon: <OrganIcon organ="BLOOD" size={16} /> });
  tabs.push({ key: 'profile', label: tr("Profile"), icon: <UserCircle size={16} /> });
  const active = tab && tabs.some((x) => x.key === tab) ? tab : tabs[0]?.key ?? 'pledge';
  const [kind, id] = active.split(':');

  return (
    <CitizenLayout>
      <Hero d={d} go={go} />
      {ov.loading ? <Loading /> : ov.error ? <ErrorBox error={ov.error} onRetry={ov.reload} /> : (
        <>
          <div className="cz-tabs" role="tablist" aria-label={tr("Your sections")}>
            {tabs.map((x) => (
              <button key={x.key} role="tab" aria-selected={active === x.key} onClick={() => go(x.key)}>{x.icon}{x.label}</button>
            ))}
          </div>
          <div className="cz-panel" role="tabpanel">
            {kind === 'pledge' && <PledgeTab onChanged={ov.reload} />}
            {kind === 'blood' && <BloodTab />}
            {kind === 'profile' && <ProfileTab kyc={<Kyc onDone={refresh} />} />}
            {kind === 'patient' && <PatientTab r={d!.patient.find((r) => r.id === id)} />}
            {kind === 'living' && <LivingTab p={d!.living.find((p) => p.id === id)} />}
            {kind === 'family' && <FamilyTab f={d!.family.find((f) => f.id === id)} />}
            {tabs.length === 3 && kind === 'pledge' && <p className="faint" style={{ marginTop: 16 }}>{tr("No waiting-list registration is linked to your mobile number yet. Your transplant hospital registers you; ask your coordinator to add this mobile number or your ABHA number.")}</p>}
          </div>
          {kind !== 'profile' && <Impact />}
        </>
      )}
    </CitizenLayout>
  );
}
