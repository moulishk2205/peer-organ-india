import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../../lib/api';
import { fmtDateTime, title } from '../../../lib/format';
import { Badge, Card, Empty, ErrorBox, Field, Loading, Modal, PageHeader, Tabs, useAction, useAsync } from '../../../components/ui';
import { tr, trs } from '../../../lib/i18n';

const entityLink = (f: any) =>
  f.entity_type === 'living_pair' ? `/staff/living/${f.entity_id}` : f.entity_type === 'recipient' ? `/staff/recipients/${f.entity_id}` : f.entity_type === 'donor_case' ? `/staff/cases/${f.entity_id}` : null;

export default function Flags() {
  const [tab, setTab] = useState<'open' | 'all'>('open');
  const list = useAsync(() => api.get<any[]>(`/flags?open=${tab === 'open'}`), [tab]);
  const [resolve, setResolve] = useState<any>(null);
  const [text, setText] = useState('');
  const { busy, run } = useAction();

  const submit = async () => {
    const r = await run(() => api.post(`/flags/${resolve.id}/resolve`, { resolution: text }), tr("Flag resolved"));
    if (r) { setResolve(null); setText(''); await list.reload(); }
  };

  return (
    <>
      <PageHeader eyebrow={tr("Integrity")} title={tr("Integrity & antitrafficking flags")} sub={tr("Raised automatically: repeat donors, shared contacts, unrelated donors, foreign nationals, duplicate listings. HIGH flags block approval until resolved.")} />
      <Tabs tabs={[['open', tr("Open")], ['all', tr("All")]]} value={tab} onChange={setTab} />
      <Card pad={false}>
        {list.loading ? <Loading /> : list.error ? <div className="card-body"><ErrorBox error={list.error} /></div> : list.data!.length === 0 ? <Empty>{tr("No flags.")}</Empty> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>{tr("Severity")}</th><th>{tr("Flag")}</th><th>{tr("Details")}</th><th>{tr("Raised")}</th><th>{tr("Record")}</th><th>{tr("Resolution")}</th></tr></thead>
              <tbody>
                {list.data!.map((f) => {
                  const link = entityLink(f);
                  return (
                    <tr key={f.id}>
                      <td><Badge status={f.severity} /></td>
                      <td><strong>{title(f.code)}</strong></td>
                      <td className="small" style={{ maxWidth: 420 }}>{trs(f.details)}</td>
                      <td className="small nowrap">{fmtDateTime(f.created_at)}</td>
                      <td className="small">{link ? <Link to={link}>{title(f.entity_type)}</Link> : title(f.entity_type)}</td>
                      <td className="small">
                        {f.resolved_at ? <><Badge tone="ok">{tr("Resolved")}</Badge><div>{f.resolution}</div><div className="faint">{f.resolved_by_name} · {fmtDateTime(f.resolved_at)}</div></> : <button className="btn sm primary" onClick={() => setResolve(f)}>{tr("Resolve")}</button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Modal open={!!resolve} onClose={() => setResolve(null)} title={tr("Resolve flag")} footer={<><button className="btn" onClick={() => setResolve(null)}>{tr("Cancel")}</button><button className="btn primary" disabled={busy || text.trim().length < 10} onClick={submit}>{tr("Resolve")}</button></>}>
        {resolve && (
          <div className="stack">
            <p><strong>{title(resolve.code)}</strong> — {trs(resolve.details)}</p>
            <Field label={tr("Resolution (at least 10 characters)")} hint={tr("Record what was checked (documents, interviews, police verification) and the outcome.")}><textarea className="input" value={text} onChange={(e) => setText(e.target.value)} /></Field>
          </div>
        )}
      </Modal>
    </>
  );
}
