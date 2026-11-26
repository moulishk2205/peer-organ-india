import { useState } from 'react';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { fmtDateTime } from '../../../lib/format';
import { Badge, Card, Empty, ErrorBox, Field, Loading, Modal, PageHeader, useAction, useAsync } from '../../../components/ui';
import { tr, trn } from '../../../lib/i18n';

const LANG: Record<string, string> = { en: tr('English'), ta: tr('Tamil') };

export default function Letters() {
  const { user, stateWide } = useAuth();
  const list = useAsync(() => api.get<any[]>('/letters'), []);
  const { busy, run } = useAction();
  const [review, setReview] = useState<any>(null);
  const [note, setNote] = useState('');

  const moderate = async (approve: boolean) => {
    const r = await run(() => api.post(`/letters/${review.id}/moderate`, { approve, note: note || undefined }), approve ? tr("Letter approved") : tr("Letter returned"));
    if (r) { setReview(null); setNote(''); await list.reload(); }
  };

  const print = (l: any) => {
    const w = window.open('', '_blank', 'width=640,height=760');
    if (!w) return;
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
    w.document.write(`<!doctype html><title>Letter of gratitude</title><body style="font-family:Geist,system-ui,sans-serif;max-width:560px;margin:48px auto;font-size:16px;line-height:24px;color:#222">
      <div style="font-size:12px;letter-spacing:.12em;color:#0b7a66">PEER ORGAN INDIA</div>
      <h1 style="font-weight:600;font-size:30px;line-height:36px">A letter from a recipient</h1>
      <p style="white-space:pre-wrap">${esc(l.body)}</p>
      <p style="font-size:12px;color:#777;margin-top:40px">Shared anonymously with the consent of the recipient, after review by the transplant coordinator.</p></body>`);
    w.document.close();
    setTimeout(() => { w.focus(); w.print(); }, 300);
  };

  // Only moderate letters written by your hospital's own recipients (or all, for state officers).
  const canModerate = (l: any) => l.status === 'SUBMITTED' && (stateWide || l.hospital_id === user?.org_id);
  const canPrint = (l: any) => l.status === 'APPROVED';

  return (
    <>
      <PageHeader eyebrow={tr("Families")} title={tr("Gratitude letters")} sub={tr("Recipients may write anonymously to their donor's family. Review each letter before it is shared.")} />
      <div className="alert-box info" style={{ marginBottom: 16 }}>
        {trn("{0} names, places, hospital or doctor names, dates of surgery, contact details, social media handles, or photos. Families may meet only if both sides request it through the coordinators.", { 0: <strong>{tr("Before approving, remove anything identifying:")}</strong> })}
      </div>
      <Card pad={false}>
        {list.loading ? <Loading /> : list.error ? <div className="card-body"><ErrorBox error={list.error} /></div> : list.data!.length === 0 ? <Empty>{tr("No letters yet.")}</Empty> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>{tr("Received")}</th><th>{tr("Recipient")}</th><th>{tr("Donor case")}</th><th>{tr("Language")}</th><th>{tr("Status")}</th><th /></tr></thead>
              <tbody>
                {list.data!.map((l) => (
                  <tr key={l.id}>
                    <td className="small">{fmtDateTime(l.created_at)}</td>
                    <td className="mono small">{l.registry_id}</td>
                    <td className="small"><span className="mono">{l.case_no ?? '—'}</span><div className="faint">{l.donor_hospital}</div></td>
                    <td className="small">{LANG[l.language] ?? l.language}</td>
                    <td><Badge status={l.status} />{l.moderation_note && <div className="faint">{l.moderation_note}</div>}</td>
                    <td className="right nowrap">
                      <button className="btn sm" onClick={() => setReview(l)}>{canModerate(l) ? tr("Review") : tr("Read")}</button>{' '}
                      {canPrint(l) && <button className="btn sm" onClick={() => print(l)}>{tr("Print for family")}</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Modal
        open={!!review}
        onClose={() => setReview(null)}
        title={tr("Letter")}
        wide
        footer={review && canModerate(review) ? <><button className="btn" disabled={busy} onClick={() => moderate(false)}>{tr("Return to writer")}</button><button className="btn primary" disabled={busy} onClick={() => moderate(true)}>{tr("Approve for sharing")}</button></> : <button className="btn" onClick={() => setReview(null)}>{tr("Close")}</button>}
      >
        {review && (
          <div className="stack">
            <blockquote className="title-2" style={{ whiteSpace: 'pre-wrap', margin: 0, padding: '12px 16px', border: '1px solid var(--border-strong)', background: 'var(--surface-2)', borderRadius: 8 }}>{review.body}</blockquote>
            {canModerate(review) && <Field label={tr("Note to writer (required if returning)")} hint={tr("e.g. 'Please remove the name of your town.'")}><textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
          </div>
        )}
      </Modal>
    </>
  );
}
