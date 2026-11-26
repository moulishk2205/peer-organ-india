import { useState } from 'react';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { useLiveRefresh } from '../../../lib/live';
import { fmtDateTime, fmtRelative, title } from '../../../lib/format';
import { Badge, Card, Empty, ErrorBox, Field, Loading, Modal, PageHeader, useAction, useAsync } from '../../../components/ui';
import { tr, trn, trs } from '../../../lib/i18n';

const ACTION_INFO: Record<string, string> = {
  ORGAN_DISCARD: tr("Irreversibly marks a donated organ as not usable."),
  ALLOCATION_OVERRIDE: tr("Allocates an organ outside the policy ranking (e.g. medical emergency)."),
  POLICY_ACTIVATE: tr("Changes the allocation rules used for every organ in the state."),
  EXCHANGE_APPROVE: tr("Commits hospitals to simultaneous paired exchange surgeries."),
};

export default function Approvals() {
  const { user } = useAuth();
  const list = useAsync(() => api.get<any[]>('/approvals'), []);
  useLiveRefresh(list.reload);
  const { busy, run } = useAction();
  const [reject, setReject] = useState<any>(null);
  const [reason, setReason] = useState('');

  const decide = async (a: any, approve: boolean, why?: string) => {
    const r = await run(() => api.post(`/approvals/${a.id}/decide`, { approve, reason: why || undefined }), approve ? tr("Approved and executed") : tr("Rejected"));
    if (r) { setReject(null); setReason(''); await list.reload(); }
  };
  const cancel = async (a: any) => {
    const r = await run(() => api.post(`/approvals/${a.id}/cancel`), tr("Request cancelled"));
    if (r) await list.reload();
  };

  const pending = (list.data ?? []).filter((a) => a.status === 'PENDING');
  const history = (list.data ?? []).filter((a) => a.status !== 'PENDING');

  return (
    <>
      <PageHeader eyebrow={tr("Governance")} title={tr("Two person approvals")} sub={tr("Irreversible or high impact actions need a second authorised person. You can never approve a request you raised yourself.")} />
      {list.loading ? <Loading /> : list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : (
        <div className="stack" style={{ '--gap': '16px' } as React.CSSProperties}>
          <Card title={tr("Pending ({0})", pending.length)} pad={pending.length > 0}>
            {pending.length === 0 ? <Empty>{tr("Nothing waiting for a decision.")}</Empty> : (
              <div className="stack">
                {pending.map((a) => {
                  const mine = a.requested_by === user?.id;
                  return (
                    <div key={a.id} className="card pad accent">
                      <div className="row between top">
                        <div className="grow">
                          <div className="row"><Badge tone="warn">{title(a.action_type)}</Badge><span className="faint">{trn("{0} · by {1}", { 0: fmtRelative(a.requested_at), 1: a.requested_by_name })}</span></div>
                          <p style={{ marginTop: 4 }}>{trs(a.summary)}</p>
                          <p className="faint">{ACTION_INFO[a.action_type]}</p>
                        </div>
                        <div className="row">
                          {mine ? (
                            <><span className="faint">{tr("Waiting for a colleague")}</span><button className="btn sm" disabled={busy} onClick={() => cancel(a)}>{tr("Cancel request")}</button></>
                          ) : (
                            <><button className="btn sm" disabled={busy} onClick={() => setReject(a)}>{tr("Reject")}</button><button className="btn sm primary" disabled={busy} onClick={() => decide(a, true)}>{tr("Approve")}</button></>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
          <Card title={tr("History")} pad={false}>
            {history.length === 0 ? <Empty>{tr("No decided requests.")}</Empty> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>{tr("Action")}</th><th>{tr("Summary")}</th><th>{tr("Requested")}</th><th>{tr("Decision")}</th><th>{tr("Reason")}</th></tr></thead>
                  <tbody>
                    {history.map((a) => (
                      <tr key={a.id}>
                        <td className="small">{title(a.action_type)}</td>
                        <td className="small">{trs(a.summary)}</td>
                        <td className="small">{a.requested_by_name}<div className="faint">{fmtDateTime(a.requested_at)}</div></td>
                        <td><Badge status={a.status} /><div className="faint">{a.decided_by_name} {fmtDateTime(a.decided_at)}</div></td>
                        <td className="small">{a.reason ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}
      <Modal open={!!reject} onClose={() => setReject(null)} title={tr("Reject request")} footer={<><button className="btn" onClick={() => setReject(null)}>{tr("Cancel")}</button><button className="btn danger" disabled={busy || reason.trim().length < 3} onClick={() => decide(reject, false, reason)}>{tr("Reject")}</button></>}>
        <Field label={tr("Reason (shared with the requester)")}><textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </Modal>
    </>
  );
}
