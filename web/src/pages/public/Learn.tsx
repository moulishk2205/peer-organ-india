import { Link } from 'react-router-dom';
import { PublicLayout } from '../../components/PublicLayout';
import { tr } from '../../lib/i18n';

const FAQ: [string, string][] = [
  [tr("What is brainstem death?"), tr("Brainstem death is the irreversible loss of all brainstem function. The heart may still beat with a ventilator, but the person has died. In India it must be certified by a Board of four doctors — including a neurologist or neurosurgeon and the treating doctor — on two occasions at least six hours apart. No member of the Board may belong to the transplant team.")],
  [tr("Who decides on donation after death?"), tr("Even if you have pledged, doctors will speak with the person lawfully in possession of your body — usually your family — before any retrieval. That is why telling your family is the most important step.")],
  [tr("Can I choose who receives my organs?"), tr("For donation after death, no. Organs are allocated by a published state policy using medical criteria only — urgency, waiting time, compatibility and distance. This protects everyone from discrimination and organ trading. Living donors donate to a known relative or, with Authorisation Committee approval, through a paired exchange.")],
  [tr("Will donation affect funeral rites?"), tr("No. Retrieval is a careful surgical procedure and the body is returned with dignity. Coordinators plan around the family’s wishes — for example releasing the body before sunset — and can arrange a counsellor of your faith.")],
  [tr("Is any payment involved?"), tr("Never. Buying or selling organs is a criminal offence under the Transplantation of Human Organs and Tissues Act. Donation is a free gift. Hospitals bear retrieval costs; families do not pay for donation.")],
  [tr("Can I change my mind?"), tr("Yes. You can update or revoke your pledge at any time from your account.")],
];

const FAITHS: [string, string][] = [
  [tr("Hinduism"), tr("Many teachers describe organ donation as daana — selfless giving that helps another continue their life. Cremation rites can proceed as usual after donation.")],
  [tr("Islam"), tr("Many Islamic scholars and councils have endorsed donation to save life (based on the principle that saving one life is like saving all of humanity), with respect for the body and family consent.")],
  [tr("Christianity"), tr("Major churches regard donation as an act of love and charity, consistent with Christian teaching.")],
  [tr("Sikhism"), tr("Sewa — selfless service — is central to Sikh teaching; donation is widely seen as an expression of it.")],
  [tr("Jainism & Buddhism"), tr("Compassion and the relief of suffering underpin both traditions; many followers choose donation, especially of eyes and tissues.")],
];

export default function Learn() {
  return (
    <PublicLayout>
      <section className="public-section">
        <h2>{tr("Understanding donation")}</h2>
        <div className="stack" style={{ gap: 12 }}>
          {FAQ.map(([q, a]) => (
            <details key={q} className="pcard">
              <summary style={{ cursor: 'pointer', fontWeight: 600, color: '#ffffff' }}>{q}</summary>
              <p style={{ marginTop: 8 }}>{a}</p>
            </details>
          ))}
        </div>
      </section>
      <section className="public-section">
        <h2>{tr("Faith and donation")}</h2>
        <p className="muted" style={{ marginBottom: 16 }}>
          {tr("Views differ within every tradition. If you would like to talk with a counsellor of your faith, add this to your pledge or tell the hospital coordinator — the platform records it and the coordinator arranges it. Faith preferences are used only for care and counselling, never for allocation.")}
        </p>
        <div className="grid cols-3">
          {FAITHS.map(([h, p]) => (
            <div key={h} className="pcard">
              <h3>{h}</h3>
              <p>{p}</p>
            </div>
          ))}
        </div>
      </section>
      <section className="public-section" style={{ textAlign: 'center', paddingBottom: 80 }}>
        <Link className="btn primary lg" to="/login/citizen">{tr("Register your pledge")}</Link>
      </section>
    </PublicLayout>
  );
}
