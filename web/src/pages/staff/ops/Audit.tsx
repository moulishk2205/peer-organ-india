import { useState } from 'react';
import { api, qs } from '../../../lib/api';
import { fmtDateTime } from '../../../lib/format';
import { Card, Empty, ErrorBox, Field, Loading, PageHeader, useAction, useAsync } from '../../../components/ui';
import { tr, trn } from '../../../lib/i18n';

export default function Audit() {
  const [filters, setFilters] = useState({ action: '', entityType: '', entityId: '' });
  const [applied, setApplied] = useState(filters);
  const [rows, setRows] = useState<any[]>([]);
  const [more, setMore] = useState(true);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [verify, setVerify] = useState<any>(null);
  const { busy, run } = useAction();

  const page = useAsync(async () => {
    const r = await api.get<any[]>(`/audit${qs({ ...applied, limit: 100 })}`);
    setRows(r);
    setMore(r.length === 100);
    return r;
  }, [applied]);

  const loadMore = async () => {
    const last = rows[rows.length - 1];
    if (!last) return;
    const r = await run(() => api.get<any[]>(`/audit${qs({ ...applied, limit: 100, before: last.seq })}`));
    if (r) { setRows([...rows, ...r]); setMore(r.length === 100); }
  };
  const doVerify = async () => {
    const r = await run(() => api.get('/audit/verify'));
    if (r) setVerify(r);
  };

  return (
    <>
      <PageHeader
        eyebrow={tr("Governance")}
        title={tr("Audit log")}
        sub={tr("Every action is recorded in an append only, hash chained log. Altering or deleting any past entry breaks verification from that point on.")}
        actions={<button className="btn primary" disabled={busy} onClick={doVerify}>{tr("Verify chain integrity")}</button>}
      />
      {verify && (
        <div className={`alert-box ${verify.ok ? 'ok' : 'error'}`} style={{ marginBottom: 16 }}>
          {verify.ok
            ? <>{trn("Chain intact — {0} entries verified. Head hash {1}", { 0: verify.checked, 1: <span className="mono">{verify.headHash.slice(0, 24)}…</span> })}</>
            : <>{trn("{0} at entry #{1} after {2} valid entries. Escalate to the State IT cell immediately.", { 0: <strong>{tr("Tampering detected")}</strong>, 1: verify.brokenAt, 2: verify.checked })}</>}
        </div>
      )}
      <Card>
        <form className="row" onSubmit={(e) => { e.preventDefault(); setApplied(filters); }}>
          <Field label={tr("Action starts with")}><input className="input" placeholder={tr("e.g. offer., allocation., auth.")} value={filters.action} onChange={(e) => setFilters({ ...filters, action: e.target.value })} /></Field>
          <Field label={tr("Entity type")}>
            <select className="input" value={filters.entityType} onChange={(e) => setFilters({ ...filters, entityType: e.target.value })}>
              <option value="">{tr("Any")}</option>
              {['donor_case', 'case_organ', 'offer', 'recipient', 'living_pair', 'user', 'organization', 'policy', 'approval', 'pledge', 'exchange_run', 'document', 'letter'].map((t) => <option key={t}>{t}</option>)}
            </select>
          </Field>
          <Field label={tr("Entity ID")}><input className="input mono" value={filters.entityId} onChange={(e) => setFilters({ ...filters, entityId: e.target.value })} /></Field>
          <div className="field"><label>&nbsp;</label><button className="btn">{tr("Apply")}</button></div>
        </form>
      </Card>
      <div style={{ marginTop: 16 }}>
        <Card pad={false}>
          {page.loading ? <Loading /> : page.error ? <div className="card-body"><ErrorBox error={page.error} /></div> : rows.length === 0 ? <Empty>{tr("No entries.")}</Empty> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>#</th><th>{tr("Time")}</th><th>{tr("Actor")}</th><th>{tr("Action")}</th><th>{tr("Entity")}</th><th>{tr("Details")}</th><th>{tr("Hash")}</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.seq}>
                      <td className="mono small">{r.seq}</td>
                      <td className="small nowrap">{fmtDateTime(r.ts)}</td>
                      <td className="small">{r.actor ?? <span className="faint">{tr("system")}</span>}<div className="faint">{r.org ?? ''}{r.ip ? ` · ${r.ip}` : ''}</div></td>
                      <td className="mono small">{r.action}</td>
                      <td className="small">{r.entity_type ?? '—'}<div className="faint mono">{r.entity_id ? `${String(r.entity_id).slice(0, 8)}…` : ''}</div></td>
                      <td className="small" style={{ maxWidth: 380 }}>
                        {r.data && Object.keys(r.data).length > 0 ? (
                          expanded === r.seq
                            ? <pre className="mono small" style={{ whiteSpace: 'pre-wrap', margin: 0 }} onClick={() => setExpanded(null)}>{JSON.stringify(r.data, null, 2)}</pre>
                            : <button className="btn sm ghost" onClick={() => setExpanded(r.seq)}>{JSON.stringify(r.data).slice(0, 60)}{JSON.stringify(r.data).length > 60 ? '…' : ''}</button>
                        ) : '—'}
                      </td>
                      <td className="mono faint" title={tr("hash {0}\nprev {1}", r.hash, r.prev_hash)}>{r.hash.slice(0, 10)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {more && rows.length > 0 && <div className="card-body"><button className="btn" disabled={busy} onClick={loadMore}>{tr("Load older entries")}</button></div>}
        </Card>
      </div>
    </>
  );
}
