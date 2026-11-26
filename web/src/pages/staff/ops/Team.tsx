import { useState } from 'react';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { fmtDate, fmtRelative, ROLE_LABELS } from '../../../lib/format';
import { Badge, Card, Empty, ErrorBox, Field, Loading, Modal, PageHeader, useAction, useAsync } from '../../../components/ui';
import { tr, trn } from '../../../lib/i18n';

const HOSPITAL_ROLES = ['HOSPITAL_ADMIN', 'TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'ICU_PHYSICIAN', 'BRAIN_DEATH_BOARD', 'HLA_LAB', 'LOGISTICS'];
const STATE_ROLES = ['SOTTO_OFFICER', 'AUTH_COMMITTEE'];

function RolePicker({ value, onChange, allowState }: { value: string[]; onChange: (v: string[]) => void; allowState: boolean }) {
  const roles = allowState ? [...HOSPITAL_ROLES, ...STATE_ROLES] : HOSPITAL_ROLES;
  return (
    <div className="stack" style={{ '--gap': '4px' } as React.CSSProperties}>
      {roles.map((r) => (
        <label key={r} className="check">
          <input type="checkbox" checked={value.includes(r)} onChange={() => onChange(value.includes(r) ? value.filter((x) => x !== r) : [...value, r])} />
          {ROLE_LABELS[r] ?? r}
        </label>
      ))}
    </div>
  );
}

export default function Team() {
  const { user, stateWide } = useAuth();
  const [orgId, setOrgId] = useState<string>('');
  const orgs = useAsync(() => (stateWide ? api.get<any[]>('/orgs') : Promise.resolve([])), [stateWide]);
  const effectiveOrg = orgId || user?.org_id || '';
  const staff = useAsync(() => api.get<any[]>(`/staff${orgId ? `?orgId=${orgId}` : ''}`), [orgId]);
  const invites = useAsync(() => (effectiveOrg === user?.org_id ? api.get<any[]>('/staff/invites') : Promise.resolve([])), [effectiveOrg]);
  const { busy, run } = useAction();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inv, setInv] = useState({ name: '', email: '', designation: '', hprId: '', roles: [] as string[] });
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [edit, setEdit] = useState<any>(null);
  const [editRoles, setEditRoles] = useState<string[]>([]);

  const sendInvite = async () => {
    const body: any = { name: inv.name, email: inv.email, roles: inv.roles };
    if (inv.designation) body.designation = inv.designation;
    if (inv.hprId) body.hprId = inv.hprId;
    if (orgId) body.orgId = orgId;
    const r = await run(() => api.post('/staff/invite', body), tr("Invitation created"));
    if (r) { setInviteUrl(r.inviteUrl); await invites.reload(); }
  };
  const patch = async (id: string, body: any, msg: string) => {
    const r = await run(() => api.patch(`/staff/${id}`, body), msg);
    if (r) { setEdit(null); await staff.reload(); }
  };
  const clinical = inv.roles.some((r) => ['TRANSPLANT_SURGEON', 'ICU_PHYSICIAN', 'BRAIN_DEATH_BOARD'].includes(r));

  return (
    <>
      <PageHeader
        eyebrow={tr("Access control")}
        title={tr("Team & access")}
        sub={tr("Roles are assigned here only — nobody can choose their own role. Clinicians must hold a verified Healthcare Professional Registry (HPR) ID.")}
        actions={<button className="btn primary" onClick={() => { setInviteOpen(true); setInviteUrl(null); setInv({ name: '', email: '', designation: '', hprId: '', roles: [] }); }}>{tr("Invite staff")}</button>}
      />
      {stateWide && (
        <div className="row" style={{ marginBottom: 12 }}>
          <span className="label">{tr("Organisation")}</span>
          <select className="input" style={{ maxWidth: 420 }} value={orgId} onChange={(e) => setOrgId(e.target.value)}>
            <option value="">{trn("{0} (yours)", { 0: user?.org_name })}</option>
            {(orgs.data ?? []).filter((o) => o.id !== user?.org_id).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </div>
      )}
      <Card pad={false}>
        {staff.loading ? <Loading /> : staff.error ? <div className="card-body"><ErrorBox error={staff.error} onRetry={staff.reload} /></div> : staff.data!.length === 0 ? <Empty>{tr("No staff accounts.")}</Empty> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>{tr("Name")}</th><th>{tr("Roles")}</th><th>HPR</th><th>MFA</th><th>{tr("Status")}</th><th>{tr("Last sign in")}</th><th /></tr></thead>
              <tbody>
                {staff.data!.map((s) => (
                  <tr key={s.id}>
                    <td><strong>{s.name}</strong><div className="faint">{s.email} · {s.designation ?? '—'}</div></td>
                    <td className="small">{s.roles.map((r: string) => ROLE_LABELS[r] ?? r).join(', ')}</td>
                    <td className="small">{s.hpr_id ? <>{s.hpr_verified ? <Badge tone="ok">{tr("Verified")}</Badge> : <Badge tone="warn">{tr("Unverified")}</Badge>} <span className="mono faint">{s.hpr_id}</span></> : <span className="faint">—</span>}</td>
                    <td>{s.mfa_enabled ? <Badge tone="ok">{tr("On")}</Badge> : <Badge tone="warn">{tr("Off")}</Badge>}</td>
                    <td><Badge status={s.status} /></td>
                    <td className="small">{s.last_login_at ? fmtRelative(s.last_login_at) : tr("Never")}</td>
                    <td className="right">{s.id !== user?.id && <button className="btn sm" onClick={() => { setEdit(s); setEditRoles(s.roles); }}>{tr("Manage")}</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {(invites.data ?? []).length > 0 && (
        <div style={{ marginTop: 16 }}>
          <Card title={tr("Invitations")} pad={false}>
            <table className="table">
              <thead><tr><th>{tr("Name")}</th><th>{tr("Email")}</th><th>{tr("Roles")}</th><th>{tr("Status")}</th></tr></thead>
              <tbody>
                {invites.data!.map((i) => (
                  <tr key={i.id}>
                    <td>{i.name}</td><td className="small">{i.email}</td>
                    <td className="small">{i.roles.map((r: string) => ROLE_LABELS[r] ?? r).join(', ')}</td>
                    <td>{i.accepted_at ? <Badge tone="ok">{trn("Accepted {0}", { 0: fmtDate(i.accepted_at) })}</Badge> : new Date(i.expires_at) < new Date() ? <Badge tone="danger">{tr("Expired")}</Badge> : <Badge tone="warn">{trn("Pending until {0}", { 0: fmtDate(i.expires_at) })}</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      <Modal open={inviteOpen} onClose={() => setInviteOpen(false)} title={tr("Invite a staff member")} footer={inviteUrl ? <button className="btn primary" onClick={() => setInviteOpen(false)}>{tr("Done")}</button> : <><button className="btn" onClick={() => setInviteOpen(false)}>{tr("Cancel")}</button><button className="btn primary" disabled={busy || !inv.name || !inv.email || inv.roles.length === 0 || (clinical && !inv.hprId)} onClick={sendInvite}>{tr("Create invitation")}</button></>}>
        {inviteUrl ? (
          <div className="stack">
            <div className="alert-box ok">{tr("Invitation created. Share this one time link securely (valid 7 days). In production it is emailed automatically.")}</div>
            <div className="row"><code className="mono grow" style={{ wordBreak: 'break-all' }}>{inviteUrl}</code><button className="btn sm" onClick={() => navigator.clipboard?.writeText(inviteUrl)}>{tr("Copy")}</button></div>
          </div>
        ) : (
          <div className="stack">
            <div className="form-grid">
              <Field label={tr("Full name")}><input className="input" value={inv.name} onChange={(e) => setInv({ ...inv, name: e.target.value })} /></Field>
              <Field label={tr("Official email")}><input className="input" type="email" value={inv.email} onChange={(e) => setInv({ ...inv, email: e.target.value })} /></Field>
              <Field label={tr("Designation")}><input className="input" value={inv.designation} onChange={(e) => setInv({ ...inv, designation: e.target.value })} /></Field>
              <Field label={`HPR ID${clinical ? ' (required for clinicians)' : ''}`} hint={tr("14 digits, e.g. 71-1234-5678-9012")}><input className="input mono" value={inv.hprId} onChange={(e) => setInv({ ...inv, hprId: e.target.value })} /></Field>
            </div>
            <Field label={tr("Roles")}><RolePicker value={inv.roles} onChange={(roles) => setInv({ ...inv, roles })} allowState={stateWide} /></Field>
          </div>
        )}
      </Modal>

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit ? tr("Manage {0}", edit.name) : ''} footer={<><button className="btn" onClick={() => setEdit(null)}>{tr("Close")}</button><button className="btn primary" disabled={busy || editRoles.length === 0} onClick={() => patch(edit.id, { roles: editRoles }, tr("Roles updated"))}>{tr("Save roles")}</button></>}>
        {edit && (
          <div className="stack">
            <Field label={tr("Roles")} hint={tr("Changing roles signs the user out of all sessions.")}><RolePicker value={editRoles} onChange={setEditRoles} allowState={stateWide} /></Field>
            <div className="divider" />
            <div className="row">
              {edit.status === 'ACTIVE' ? <button className="btn danger" disabled={busy} onClick={() => patch(edit.id, { status: 'DISABLED' }, tr("Account disabled"))}>{tr("Disable account")}</button> : <button className="btn" disabled={busy} onClick={() => patch(edit.id, { status: 'ACTIVE' }, tr("Account reenabled"))}>{tr("Re-enable account")}</button>}
              {edit.mfa_enabled && <button className="btn" disabled={busy} onClick={() => patch(edit.id, { resetMfa: true }, tr("MFA reset — user must enrol again"))}>{tr("Reset MFA (lost phone)")}</button>}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
