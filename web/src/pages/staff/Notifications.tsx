import { Link } from 'react-router-dom';
import { useLive } from '../../lib/live';
import { fmtDateTime } from '../../lib/format';
import { Badge, Card, Empty, PageHeader } from '../../components/ui';
import { tr, trs } from '../../lib/i18n';

export default function Notifications() {
  const { notifications, markAllRead, unread } = useLive();
  return (
    <>
      <PageHeader title={tr("Notifications")} sub={tr("Critical alerts are also sent by SMS to your registered mobile.")} actions={unread > 0 && <button className="btn" onClick={markAllRead}>{tr("Mark all as read")}</button>} />
      <Card pad={false}>
        {!notifications.length ? <Empty>{tr("No notifications.")}</Empty> : (
          <table className="table">
            <tbody>
              {notifications.map((n) => (
                <tr key={n.id} style={{ fontWeight: n.read_at ? 400 : 600 }}>
                  <td style={{ width: 110 }}><Badge tone={n.severity === 'critical' ? 'danger' : n.severity === 'warning' ? 'warn' : 'info'}>{n.severity}</Badge></td>
                  <td>{n.link ? <Link to={n.link}>{trs(n.title)}</Link> : trs(n.title)}{n.body && <div className="faint" style={{ fontWeight: 400 }}>{trs(n.body)}</div>}</td>
                  <td className="faint nowrap right">{fmtDateTime(n.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
