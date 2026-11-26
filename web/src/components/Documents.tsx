import { useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDateTime } from '../lib/format';
import { Badge, Card, Empty, ErrorBox, Field, Loading, Modal, useAction, useAsync } from './ui';
import { FormCheckButton } from './AiAssist';
import { tr, trn } from '../lib/i18n';

const AI_CHECKABLE = ['FORM_10_BRAIN_STEM_DEATH', 'FORM_8_FAMILY_CONSENT'];

type Doc = { id: string; doc_type: string; filename: string; size_bytes: number; sha256: string; status: string; uploaded_at: string; uploaded_by_name: string; verified_by_name: string | null; review_note: string | null; signature?: { kind?: string; signers?: unknown[] } | null };

/**
 * Document vault for a case / pair / recipient. Files are hashed (SHA-256) on upload,
 * verified by a second person, and integrity checked on every download.
 */
export function Documents({ entityType, entityId, required = [], title = tr("Documents"), onChange }: { entityType: string; entityId: string; required?: string[]; title?: string; onChange?: () => void }) {
  const { can } = useAuth();
  const docs = useAsync(() => api.get<Doc[]>(`/documents?entityType=${entityType}&entityId=${entityId}`), [entityId]);
  const types = useAsync(() => api.get<Record<string, string>>('/documents/types'), []);
  const [open, setOpen] = useState(false);
  const [docType, setDocType] = useState(required[0] ?? 'OTHER');
  const [file, setFile] = useState<File | null>(null);
  const [review, setReview] = useState<Doc | null>(null);
  const [note, setNote] = useState('');
  const { busy, run } = useAction();

  const upload = async () => {
    if (!file) return;
    const f = new FormData();
    f.append('entityType', entityType);
    f.append('entityId', entityId);
    f.append('docType', docType);
    f.append('file', file);
    const r = await run(() => api.upload('/documents', f), tr("Uploaded — awaiting verification by a second person"));
    if (r) {
      setOpen(false);
      setFile(null);
      await docs.reload();
      onChange?.();
    }
  };
  const verify = async (approve: boolean) => {
    if (!review) return;
    const r = await run(() => api.post(`/documents/${review.id}/verify`, { approve, note: note || undefined }), approve ? tr("Verified and signed") : tr("Rejected"));
    if (r) {
      setReview(null);
      setNote('');
      await docs.reload();
      onChange?.();
    }
  };

  const present = new Map((docs.data ?? []).map((d) => [d.doc_type, d.status]));
  return (
    <Card title={title} actions={can('TRANSPLANT_COORDINATOR', 'ICU_PHYSICIAN', 'BRAIN_DEATH_BOARD', 'HLA_LAB', 'HOSPITAL_ADMIN', 'TRANSPLANT_SURGEON') && <button className="btn sm primary" onClick={() => setOpen(true)}>{tr("Upload")}</button>} pad={false}>
      {required.length > 0 && (
        <div className="card-body" style={{ borderBottom: '1px solid var(--border)' }}>
          <div className="label" style={{ marginBottom: 4 }}>{tr("Required")}</div>
          <div className="stack" style={{ '--gap': '4px' } as React.CSSProperties}>
            {required.map((r) => (
              <div key={r} className="row between small">
                <span>{types.data?.[r] ?? r}</span>
                <Badge status={present.get(r) ?? 'MISSING'} tone={present.get(r) === 'VERIFIED' ? 'ok' : present.get(r) ? 'warn' : 'danger'} />
              </div>
            ))}
          </div>
        </div>
      )}
      {docs.loading ? (
        <Loading />
      ) : docs.error ? (
        <div className="card-body"><ErrorBox error={docs.error} onRetry={docs.reload} /></div>
      ) : docs.data!.length === 0 ? (
        <Empty>{tr("No documents uploaded yet.")}</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>{tr("Document")}</th><th>{tr("Status")}</th><th>{tr("Uploaded")}</th><th>{tr("Verified by")}</th><th /></tr></thead>
            <tbody>
              {docs.data!.map((d) => (
                <tr key={d.id}>
                  <td>
                    <div>{types.data?.[d.doc_type] ?? d.doc_type} {d.signature?.kind === 'ONLINE_SIGNATURES' && <Badge tone="info">{trn("Signed online · {0} signatures", { 0: d.signature.signers?.length ?? 0 })}</Badge>}</div>
                    <div className="faint mono" title={`SHA-256 ${d.sha256}`}>{d.filename} · {(d.size_bytes / 1024).toFixed(0)} KB · {d.sha256.slice(0, 10)}…</div>
                  </td>
                  <td><Badge status={d.status} />{d.review_note && <div className="faint">{d.review_note}</div>}</td>
                  <td className="small">{d.uploaded_by_name}<div className="faint">{fmtDateTime(d.uploaded_at)}</div></td>
                  <td className="small">{d.verified_by_name ?? '—'}</td>
                  <td className="right nowrap">
                    <a className="btn sm" href={`/api/documents/${d.id}/download`} target="_blank" rel="noreferrer">{tr("View")}</a>{' '}
                    {entityType === 'donor_case' && AI_CHECKABLE.includes(d.doc_type) && <>{<FormCheckButton documentId={d.id} />}{' '}</>}
                    {d.status === 'UPLOADED' && can('TRANSPLANT_COORDINATOR', 'HOSPITAL_ADMIN', 'SOTTO_OFFICER') && <button className="btn sm" onClick={() => setReview(d)}>{tr("Review")}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title={tr("Upload document")} footer={<><button className="btn" onClick={() => setOpen(false)}>{tr("Cancel")}</button><button className="btn primary" disabled={!file || busy} onClick={upload}>{tr("Upload")}</button></>}>
        <div className="stack">
          <Field label={tr("Document type")}>
            <select className="input" value={docType} onChange={(e) => setDocType(e.target.value)}>
              {Object.entries(types.data ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label={tr("File")} hint={tr("PDF, PNG or JPEG. The file is fingerprinted (SHA-256) and must be verified by a colleague.")}>
            <input className="input" type="file" accept="application/pdf,image/png,image/jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </Field>
        </div>
      </Modal>

      <Modal open={!!review} onClose={() => setReview(null)} title={tr("Verify document")} footer={<><button className="btn" onClick={() => verify(false)} disabled={busy}>{tr("Reject")}</button><button className="btn primary" onClick={() => verify(true)} disabled={busy}>{tr("Verify & sign")}</button></>}>
        {review && (
          <div className="stack">
            <p>{tr("Open the file, check it is complete, legible, signed and belongs to this case. Verifying applies your digital signature.")}</p>
            {entityType === 'donor_case' && AI_CHECKABLE.includes(review.doc_type) && <div className="row"><FormCheckButton documentId={review.id} label={tr("Check the form with AI first")} /></div>}
            <a className="btn" href={`/api/documents/${review.id}/download`} target="_blank" rel="noreferrer">{trn("Open {0}", { 0: review.filename })}</a>
            <Field label={tr("Note (required when rejecting)")}><textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </div>
        )}
      </Modal>
    </Card>
  );
}
