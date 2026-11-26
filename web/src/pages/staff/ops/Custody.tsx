import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { useLiveRefresh } from '../../../lib/live';
import { fmtDateTime, organLabel, title } from '../../../lib/format';
import { Badge, Card, Empty, ErrorBox, Field, Loading, Modal, PageHeader, useAction, useAsync } from '../../../components/ui';
import { tr, trn } from '../../../lib/i18n';

const hasDetector = typeof window !== 'undefined' && 'BarcodeDetector' in window;

export default function Custody() {
  const { code } = useParams();
  const nav = useNavigate();
  const { can } = useAuth();
  const [input, setInput] = useState(code ?? '');
  const [scanning, setScanning] = useState(false);
  useEffect(() => {
    setInput(code ?? '');
  }, [code]);

  return (
    <>
      <PageHeader eyebrow={tr("Logistics")} title={tr("Chain of custody")} sub={tr("Every organ box carries a QR label. Each handover is scanned with temperature and seal status, building an unbroken record from retrieval to theatre.")} />
      <Card title={tr("Find a package")}>
        <form className="row" onSubmit={(e) => { e.preventDefault(); if (input.trim()) nav(`/staff/custody/${encodeURIComponent(input.trim().toUpperCase())}`); }}>
          <input className="input mono grow" style={{ maxWidth: 360 }} placeholder={tr("PO-XXXXXXX-XXXXXX")} value={input} onChange={(e) => setInput(e.target.value)} aria-label={tr("Package label code")} />
          <button className="btn primary">{tr("Open")}</button>
          {hasDetector && <button type="button" className="btn" onClick={() => setScanning(true)}>{tr("Scan QR with camera")}</button>}
        </form>
      </Card>
      {scanning && <CameraScanner onClose={() => setScanning(false)} onCode={(c) => { setScanning(false); nav(`/staff/custody/${encodeURIComponent(c)}`); }} />}
      <div style={{ marginTop: 16 }}>{code ? <PackageView code={code} /> : <SealSection />}</div>
      {can('HOSPITAL_ADMIN', 'LOGISTICS') && <div style={{ marginTop: 16 }}><Devices /></div>}
    </>
  );
}

function CameraScanner({ onClose, onCode }: { onClose: () => void; onCode: (c: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let stream: MediaStream | null = null;
    let stop = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (!video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        const detector = new (window as any).BarcodeDetector({ formats: ['qr_code'] });
        const loop = async () => {
          if (stop || !video.current) return;
          try {
            const codes = await detector.detect(video.current);
            if (codes.length) return onCode(String(codes[0].rawValue).trim());
          } catch { /* keep trying */ }
          setTimeout(loop, 300);
        };
        void loop();
      } catch (e) {
        setErr(tr("Camera unavailable: {0}", (e as Error).message));
      }
    })();
    return () => {
      stop = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onCode]);
  return (
    <Modal open onClose={onClose} title={tr("Scan package QR")}>
      {err ? <ErrorBox error={err} /> : <video ref={video} style={{ width: '100%', borderRadius: 8, background: '#000' }} muted playsInline />}
    </Modal>
  );
}

function PackageView({ code }: { code: string }) {
  const { can } = useAuth();
  const p = useAsync(() => api.get<any>(`/custody/packages/${encodeURIComponent(code)}`), [code]);
  useLiveRefresh(p.reload);
  const [scan, setScan] = useState(false);
  if (p.loading) return <Loading />;
  if (p.error) return <ErrorBox error={p.error} onRetry={p.reload} />;
  const d = p.data;
  const out = (t: number | null) => t !== null && t !== undefined && (t < d.temp_min_c || t > d.temp_max_c);

  return (
    <div className="stack" style={{ '--gap': '16px' } as React.CSSProperties}>
      <div className="grid cols-3">
        <Card title={tr("Label")}>
          <div className="stack" style={{ alignItems: 'center' }}>
            <img className="qr" src={d.qr} alt={tr("QR code for {0}", d.label_code)} />
            <div className="mono">{d.label_code}</div>
            <button className="btn sm" onClick={() => printLabel(d)}>{tr("Print label")}</button>
          </div>
        </Card>
        <Card title={tr("Package")}>
          <div className="stack small">
            <div className="row between"><span className="muted">{tr("Organ")}</span><strong>{organLabel(d.organ)}</strong></div>
            <div className="row between"><span className="muted">{tr("Case")}</span><Link className="mono" to={`/staff/cases/${d.case_id}`}>{d.case_no}</Link></div>
            <div className="row between"><span className="muted">{tr("From")}</span><span>{d.donor_hospital}</span></div>
            <div className="row between"><span className="muted">{tr("To")}</span><span>{d.recipient_hospital ?? '—'}</span></div>
            <div className="row between"><span className="muted">{tr("Status")}</span><Badge status={d.status} /></div>
            <div className="row between"><span className="muted">{tr("Current holder")}</span><strong>{d.holder}</strong></div>
            <div className="row between"><span className="muted">{tr("Safe range")}</span><span>{d.temp_min_c}–{d.temp_max_c} °C</span></div>
            <div className="row between"><span className="muted">{tr("Sealed")}</span><span>{fmtDateTime(d.sealed_at)}</span></div>
          </div>
        </Card>
        <Card title={tr("Record a scan")}>
          <p className="small muted" style={{ marginBottom: 8 }}>{tr("Scan at every handover: retrieval team, then transport, then receiving hospital, then theatre. Broken seals or out of range temperatures alert the State authority and both hospitals instantly.")}</p>
          {can('LOGISTICS', 'TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON') && d.status !== 'OPENED' ? <button className="btn primary" onClick={() => setScan(true)}>{tr("Record scan")}</button> : <p className="faint">{d.status === 'OPENED' ? tr("Package opened in theatre — custody complete.") : tr("You cannot record scans.")}</p>}
        </Card>
      </div>

      <div className="grid cols-2">
        <Card title={tr("Custody timeline")}>
          {d.events.length === 0 ? <p className="muted">{tr("No events.")}</p> : (
            <ul className="timeline">
              {d.events.map((e: any) => (
                <li key={e.id}>
                  <div className="row">
                    <Badge status={e.event === 'EXCEPTION' ? 'DENIED' : e.event}>{title(e.event)}</Badge>
                    <span className="small">{e.from_party && e.event === 'HANDOFF' ? tr("{0} to ", e.from_party) : ''}{e.to_party ?? ''}</span>
                  </div>
                  <div className="faint">
                    {fmtDateTime(e.ts)} · {e.by_name ?? tr("IoT device")}
                    {e.temp_c !== null && <> · <span className={out(e.temp_c) ? 'danger-text' : ''}>{e.temp_c}°C</span></>}
                    {e.seal_intact === false && <span className="danger-text">{" "}{tr("· seal broken")}</span>}
                    {e.lat && <> · {e.lat.toFixed(3)},{e.lng.toFixed(3)}</>}
                  </div>
                  {e.notes && <div className="small">{e.notes}</div>}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={tr("Cold-box telemetry")} pad={false}>
          {d.telemetry.length === 0 ? <Empty>{tr("No IoT readings. Bind a device by posting telemetry with this label code.")}</Empty> : (
            <div className="table-wrap" style={{ maxHeight: 420, overflowY: 'auto' }}>
              <table className="table">
                <thead><tr><th>{tr("Time")}</th><th>{tr("Temp")}</th><th>{tr("Location")}</th><th>{tr("Shock")}</th></tr></thead>
                <tbody>
                  {d.telemetry.map((t: any, i: number) => (
                    <tr key={i}>
                      <td className="small">{fmtDateTime(t.ts)}</td>
                      <td className={out(t.temp_c) ? 'danger-text' : ''}><strong>{t.temp_c ?? '—'}</strong>{t.temp_c !== null && '°C'} {out(t.temp_c) && <Badge tone="danger">{tr("Out of range")}</Badge>}</td>
                      <td className="small mono">{t.lat ? `${t.lat.toFixed(3)}, ${t.lng.toFixed(3)}` : '—'}</td>
                      <td className="small">{t.shock_g ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
      {scan && <ScanModal pkg={d} onClose={() => setScan(false)} onDone={async () => { setScan(false); await p.reload(); }} />}
    </div>
  );
}

function ScanModal({ pkg, onClose, onDone }: { pkg: any; onClose: () => void; onDone: () => void }) {
  const { user } = useAuth();
  const { busy, run } = useAction();
  const receiving = user?.org_id === pkg.hospital_id;
  const [f, setF] = useState({ event: pkg.status === 'RECEIVED' ? 'OPENED' : receiving ? 'RECEIVED' : 'HANDOFF', toParty: '', tempC: '', sealIntact: true, notes: '' });
  const [geo, setGeo] = useState<{ lat: number; lng: number } | null>(null);
  const [geoMsg, setGeoMsg] = useState('');
  const locate = () => {
    if (!navigator.geolocation) return setGeoMsg(tr("Location not available on this device"));
    setGeoMsg(tr("Locating…"));
    navigator.geolocation.getCurrentPosition((pos) => { setGeo({ lat: pos.coords.latitude, lng: pos.coords.longitude }); setGeoMsg(''); }, () => setGeoMsg(tr("Location permission denied")), { timeout: 8000 });
  };
  const submit = async () => {
    const body: any = { event: f.event, sealIntact: f.sealIntact };
    if (f.toParty) body.toParty = f.toParty;
    if (f.tempC !== '') body.tempC = Number(f.tempC);
    if (f.notes) body.notes = f.notes;
    if (geo) Object.assign(body, geo);
    const r = await run(() => api.post(`/custody/packages/${encodeURIComponent(pkg.label_code)}/scan`, body), tr("Scan recorded"));
    if (r) onDone();
  };
  const tempOut = f.tempC !== '' && (Number(f.tempC) < pkg.temp_min_c || Number(f.tempC) > pkg.temp_max_c);
  return (
    <Modal open onClose={onClose} title={tr("Record scan — {0}", pkg.label_code)} footer={<><button className="btn" onClick={onClose}>{tr("Cancel")}</button><button className="btn primary" disabled={busy || (f.event === 'HANDOFF' && !f.toParty)} onClick={submit}>{tr("Record")}</button></>}>
      <div className="stack">
        <Field label={tr("Event")}>
          <select className="input" value={f.event} onChange={(e) => setF({ ...f, event: e.target.value })}>
            <option value="HANDOFF">{tr("Hand-over to next custodian")}</option>
            <option value="RECEIVED" disabled={!receiving}>{tr("Received at recipient hospital")}</option>
            <option value="OPENED" disabled={pkg.status !== 'RECEIVED'}>{tr("Opened in theatre")}</option>
            <option value="EXCEPTION">{tr("Exception / incident")}</option>
          </select>
        </Field>
        {f.event === 'HANDOFF' && <Field label={tr("Handed to (person / vehicle / flight)")}><input className="input" value={f.toParty} onChange={(e) => setF({ ...f, toParty: e.target.value })} placeholder={tr("Ambulance TN-01-AB-1234, driver name")} /></Field>}
        <Field label={tr("Box temperature (°C)")} error={tempOut ? tr("Outside safe range {0}–{1} °C — an alert will be raised", pkg.temp_min_c, pkg.temp_max_c) : undefined}>
          <input className="input" type="number" step="0.1" value={f.tempC} onChange={(e) => setF({ ...f, tempC: e.target.value })} />
        </Field>
        <label className="check"><input type="checkbox" checked={f.sealIntact} onChange={(e) => setF({ ...f, sealIntact: e.target.checked })} />{" "}{tr("Tamper seal intact")}</label>
        {!f.sealIntact && <div className="alert-box error">{tr("A broken seal triggers a critical alert to the State authority and both hospitals.")}</div>}
        <Field label={tr("Notes")}><textarea className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <div className="row"><button type="button" className="btn sm" onClick={locate}>{tr("Attach my location")}</button>{geo && <span className="faint mono">{geo.lat.toFixed(4)}, {geo.lng.toFixed(4)}</span>}{geoMsg && <span className="faint">{geoMsg}</span>}</div>
      </div>
    </Modal>
  );
}

function printLabel(d: { qr: string; label_code: string; organ: string; case_no: string; donor_hospital?: string; recipient_hospital?: string }) {
  const w = window.open('', '_blank', 'width=420,height=560');
  if (!w) return;
  const esc = (s: string) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  w.document.write(`<!doctype html><title>${esc(d.label_code)}</title><body style="font-family:Geist,system-ui,sans-serif;text-align:center;padding:16px">
    <div style="font-size:12px;letter-spacing:.15em">PEER ORGAN INDIA · HUMAN ORGAN FOR TRANSPLANT</div>
    <h2 style="margin:8px 0">${esc(organLabel(d.organ))}</h2>
    <img src="${d.qr}" style="width:240px;height:240px"/>
    <div style="font-family:'Geist Mono',monospace;font-size:18px;margin:8px 0">${esc(d.label_code)}</div>
    <div style="font-size:14px">Case ${esc(d.case_no)}<br/>${esc(d.donor_hospital ?? '')} to ${esc(d.recipient_hospital ?? '')}</div>
    <div style="font-size:12px;margin-top:12px">KEEP 2 TO 8 °C · HANDLE WITH CARE · SCAN AT EVERY HANDOVER</div></body>`);
  w.document.close();
  // Inline scripts are blocked by the CSP, so trigger printing from this window.
  setTimeout(() => {
    w.focus();
    w.print();
  }, 400);
}

function SealSection() {
  const { can } = useAuth();
  const board = useAsync(() => api.get<any[]>('/logistics/board'), []);
  const { busy, run } = useAction();
  const [organId, setOrganId] = useState('');
  const [tempC, setTempC] = useState('4');
  const [sealed, setSealed] = useState<any>(null);
  if (!can('LOGISTICS', 'TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON')) return null;
  const candidates = (board.data ?? []).filter((o) => !o.package && ['ACCEPTED', 'RETRIEVED'].includes(o.status));
  const seal = async () => {
    const r = await run(() => api.post(`/custody/organs/${organId}/package`, { sealIntact: true, tempC: tempC === '' ? undefined : Number(tempC) }), tr("Organ sealed and labelled"));
    if (r) {
      const o = candidates.find((c) => c.id === organId);
      setSealed({ ...r, organ: o?.organ, case_no: o?.case_no, donor_hospital: o?.donor_hospital, recipient_hospital: o?.recipient_hospital });
      await board.reload();
    }
  };
  return (
    <Card title={tr("Seal & label an organ")}>
      {sealed ? (
        <div className="row top">
          <img className="qr" src={sealed.qr} alt={tr("QR label")} />
          <div className="stack">
            <div className="mono" style={{ fontSize: 18 }}>{sealed.label_code}</div>
            <div className="small">{organLabel(sealed.organ)} · {sealed.case_no}</div>
            <div className="row">
              <button className="btn primary" onClick={() => printLabel(sealed)}>{tr("Print label")}</button>
              <Link className="btn" to={`/staff/custody/${sealed.label_code}`}>{tr("Open package")}</Link>
              <button className="btn ghost" onClick={() => setSealed(null)}>{tr("Seal another")}</button>
            </div>
          </div>
        </div>
      ) : board.loading ? <Loading /> : candidates.length === 0 ? (
        <p className="muted">{tr("No accepted organs awaiting packaging at your hospital.")}</p>
      ) : (
        <div className="row top">
          <Field label={tr("Organ")}>
            <select className="input" value={organId} onChange={(e) => setOrganId(e.target.value)}>
              <option value="">{tr("Select…")}</option>
              {candidates.map((o) => <option key={o.id} value={o.id}>{trn("{0} · {1} to {2}", { 0: organLabel(o.organ), 1: o.case_no, 2: o.recipient_hospital })}</option>)}
            </select>
          </Field>
          <Field label={tr("Temperature at sealing (°C)")}><input className="input" type="number" step="0.1" value={tempC} onChange={(e) => setTempC(e.target.value)} /></Field>
          <div className="field"><label>&nbsp;</label><button className="btn primary" disabled={busy || !organId} onClick={seal}>{tr("Seal & generate label")}</button></div>
        </div>
      )}
    </Card>
  );
}

function Devices() {
  const devices = useAsync(() => api.get<any[]>('/custody/devices'), []);
  const { busy, run } = useAction();
  const [name, setName] = useState('');
  const [created, setCreated] = useState<any>(null);
  const create = async () => {
    const r = await run(() => api.post('/custody/devices', { name }), tr("Device registered"));
    if (r) { setCreated(r); setName(''); await devices.reload(); }
  };
  return (
    <Card title={tr("IoT cold box devices")}>
      <div className="stack">
        <div className="row">
          <input className="input" style={{ maxWidth: 280 }} placeholder={tr("Device name, e.g. Cold box #7")} value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn primary" disabled={busy || name.length < 2} onClick={create}>{tr("Register device")}</button>
        </div>
        {created && (
          <div className="alert-box ok stack">
            <strong>{tr("Device key — shown only once. Store it in the device firmware.")}</strong>
            <code className="mono" style={{ wordBreak: 'break-all' }}>{created.apiKey}</code>
            <pre className="mono small" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{`curl -X POST ${window.location.origin}/api/custody/telemetry \\
  -H "Content-Type: application/json" \\
  -H "X-Device-Key: ${created.apiKey}" \\
  -d '{"labelCode":"PO-XXXX-XXXX","readings":[{"tempC":4.2,"lat":13.08,"lng":80.27}]}'`}</pre>
          </div>
        )}
        {devices.loading ? <Loading /> : devices.error ? <ErrorBox error={devices.error} /> : devices.data!.length === 0 ? <p className="muted">{tr("No devices registered.")}</p> : (
          <table className="table">
            <thead><tr><th>{tr("Name")}</th><th>{tr("Registered")}</th><th>{tr("Status")}</th></tr></thead>
            <tbody>{devices.data!.map((d) => <tr key={d.id}><td>{d.name}</td><td className="small">{fmtDateTime(d.created_at)}</td><td>{d.revoked_at ? <Badge tone="danger">{tr("Revoked")}</Badge> : <Badge tone="ok">{tr("Active")}</Badge>}</td></tr>)}</tbody>
          </table>
        )}
      </div>
    </Card>
  );
}
