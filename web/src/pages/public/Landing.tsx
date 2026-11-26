import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Ambulance, ArrowRight, CheckCircle, ClipboardText, Fingerprint, HandHeart, Hospital, IdentificationCard, LockKey, Phone, Scales, ShieldCheck, Sparkle, Timer, UserPlus, UsersThree, XCircle,
} from '@phosphor-icons/react';
import { PublicLayout } from '../../components/PublicLayout';
import { OrganIcon, ViabilityRing } from '../../components/brand';
import { Faq, OfferMonitor, Reveal, TaglineReveal } from '../../components/landing/hospital';
import { useCountUp, useInView } from '../../components/landing/hooks';
import { OrganJourney } from '../../components/landing/organ-journey/OrganJourney';
import { api } from '../../lib/api';
import { useAsync } from '../../components/ui';
import '../../landing.css';
import { tr, trn } from '../../lib/i18n';

/* ------------------------------------------------------------------ copy (no hyphens, sentence case) */
const BENEFITS = [
  { icon: Timer, title: tr("Offers answered in minutes"), text: tr("Each offer reaches your coordinator and surgeon in the app and by SMS with a timer: 20 minutes for a heart, 45 for a kidney. If nobody answers, it moves to the next patient automatically.") },
  { icon: Scales, title: tr("Rankings you can defend"), text: tr("Every allocation shows the points behind each patient under the published state policy, with the policy version recorded so the ranking can be reproduced years later.") },
  { icon: Ambulance, title: tr("No organ lost to logistics"), text: tr("A viability clock on every organ, a transport planner for road, green corridor, air and rail, QR custody scans at each handover and alerts when a cold box drifts out of range.") },
  { icon: ClipboardText, title: tr("Paperwork done once"), text: tr("Form 7, 8 and 10 checklists, documents fingerprinted and verified by a second person, and one case room shared by every hospital involved in a donation.") },
  { icon: Sparkle, title: tr("Clinical insight on every offer"), text: tr("A graft survival estimate with its reasons, plus an AI review of strengths, risks and questions to check. It advises your surgeon and never makes the decision.") },
];

const STEPS = [
  { icon: IdentificationCard, title: tr("Apply with your registrations"), text: tr("Submit your Health Facility Registry ID, THOTA registration, location and the organs you are licensed for. It is one form.") },
  { icon: UserPlus, title: tr("The State verifies, you invite your team"), text: tr("Your SOTTO checks the registrations and invites your administrator, who adds ICU doctors, coordinators, surgeons, the HLA lab and logistics staff with the right roles.") },
  { icon: Hospital, title: tr("Go live on the state network"), text: tr("Report potential donors from the ICU, list patients, answer offers and track every organ until transplant. Practise first in the sandbox with demo accounts for every role.") },
];

const SAFEGUARDS = [
  { icon: UsersThree, title: tr("Two person rule"), text: tr("Discarding an organ, overriding a ranking or changing policy needs a second authorised officer.") },
  { icon: Fingerprint, title: tr("Tamper evident audit"), text: tr("Every action is written to a hash chained log that any SOTTO officer can verify in one click.") },
  { icon: LockKey, title: tr("Hospital data isolation"), text: tr("You see only your own patients. Emergency access to another record is time limited, alerted and reviewed.") },
  { icon: ShieldCheck, title: tr("Trafficking checks"), text: tr("Repeat donors, unrelated pairs and shared contact numbers are flagged before any committee approval.") },
  { icon: HandHeart, title: tr("Faith respected, never used to rank"), text: tr("Families can ask for a counsellor of their faith and timing for last rites. None of it is visible to allocation.") },
  { icon: Phone, title: tr("Families told only what you approve"), text: tr("Patients and donor families see updates that your coordinator publishes, never donor identities or rankings.") },
];

const FAQ: [string, string][] = [
  [tr("Which hospitals can join?"), tr("Any hospital in the state registered under THOTA as a transplant centre or a retrieval centre, with a Health Facility Registry ID. Retrieval centres can report donors and send organs even if they do not transplant.")],
  [tr("What do we need to apply?"), tr("Your HFR ID, THOTA registration number and its validity date, your location, the organs you are licensed to transplant, and the name and email of an administrator. The State authority verifies these and invites your administrator.")],
  [tr("Does it replace our hospital information system?"), tr("No. Peer Organ India handles donation, allocation, transport and follow up. Your HIS stays as it is, and the platform is built on national health data standards (FHIR and ABDM) so integration can follow.")],
  [tr("Who decides which patient gets an organ?"), tr("The published state allocation policy. Medical rules decide eligibility, then policy points rank patients, and every ranking shows its points and policy version. The AI adds at most a small, visible number of points, and the State can switch it off.")],
  [tr("Where is our data stored and who can see it?"), tr("In India. Each hospital sees only its own patients. During an offer, partner hospitals see the clinical donor data they need, without identity. Every action is recorded in an audit log that cannot be quietly altered.")],
  [tr("What happens if the internet goes down during a retrieval?"), tr("Keep your existing phone procedure as a fallback. Anything entered afterwards is timestamped and audited, and the viability clock always counts from the recorded cross clamp time.")],
  [tr("How do we train our staff?"), tr("Each role has its own short workflow and its own dashboard. A sandbox with demo accounts for every role lets your team practise a full donation before you go live.")],
  [tr("Does it cost anything to apply, and can we leave?"), tr("Applying is free and there is no charge built into the platform. Your administrator can disable any account at any time, and records stay in the audit trail as the law requires.")],
];

const ORGAN_CLOCKS: [string, number][] = [['HEART', 6], ['LUNGS', 8], ['LIVER', 12], ['PANCREAS', 18], ['KIDNEY', 36]];

/* ------------------------------------------------------------------ live proof */
function Stat({ value, label, active }: { value: number | null | undefined; label: string; active: boolean }) {
  const n = useCountUp(value ?? null, active, 1400);
  return (
    <div className="stat">
      <div className="readout mono">{value == null ? '—' : Math.round(n).toLocaleString('en-IN')}</div>
      <div className="caption-2 muted">{label}</div>
    </div>
  );
}

function LiveProof() {
  const s = useAsync(() => api.get<any>('/public/stats'), []);
  const ref = useRef<HTMLDivElement>(null);
  const seen = useInView(ref, { once: true, threshold: 0.3 });
  const d = s.data;
  return (
    <div ref={ref} className="stats">
      <Stat value={d?.hospitals} label={tr("Hospitals on the network")} active={seen} />
      <Stat value={d?.transplants} label={tr("Transplants coordinated")} active={seen} />
      <Stat value={d?.waiting} label={tr("Patients on the waiting list")} active={seen} />
      <Stat value={d?.pledges} label={tr("Citizens who have pledged")} active={seen} />
    </div>
  );
}

/* ------------------------------------------------------------------ page */
export default function Landing() {
  const loc = useLocation();
  const stats = useAsync(() => api.get<any>('/public/stats'), []);
  const cfg = useAsync(() => api.get<any>('/public/config'), []);

  useEffect(() => {
    document.title = tr("Peer Organ India · Organ allocation and transplant coordination for hospitals");
  }, []);
  // Support /#section links from the floating nav on other pages.
  useEffect(() => {
    if (!loc.hash) return;
    const el = document.getElementById(loc.hash.slice(1));
    if (el) setTimeout(() => el.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }), 50);
  }, [loc.hash]);

  const faqSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
  };

  return (
    <PublicLayout>
      {/* 1. Opening: the organ journey (holds the hero copy and the primary call to action) */}
      <OrganJourney state={cfg.data?.state} stats={stats.data} />
      <div className="lp">
        {/* 2. Problem to solution */}
        <Reveal as="section" className="block" id="problem">
          <p className="caption-3 accent">{tr("The problem")}</p>
          <h2 className="heading-2 narrow">{tr("An organ cannot wait for a callback.")}</h2>
          <div className="versus">
            <div className="vs-card">
              <h3 className="heading-6">{tr("Today")}</h3>
              <ul className="vs-list">
                {[tr("Offers passed between coordinators by phone, often at night"), tr("Spreadsheets and paper forms that each hospital keeps separately"), tr("No shared clock for how long each organ stays viable"), tr("Rankings and declines that are hard to explain later")].map((x) => (
                  <li key={x}><XCircle size={20} weight="fill" aria-hidden className="red" /><span className="body-6">{x}</span></li>
                ))}
              </ul>
            </div>
            <div className="vs-card good">
              <h3 className="heading-6">{tr("With Peer Organ India")}</h3>
              <ul className="vs-list">
                {[tr("Timed offers sent to the right surgeon, moving on by themselves"), tr("One case record with checklists and signed documents"), tr("A viability clock on every organ, from cross clamp to theatre"), tr("Every decision explained, versioned and recorded")].map((x) => (
                  <li key={x}><CheckCircle size={20} weight="fill" aria-hidden className="accent" /><span className="body-6">{x}</span></li>
                ))}
              </ul>
            </div>
          </div>
        </Reveal>

        {/* 3. Benefits */}
        <Reveal as="section" className="block" id="platform">
          <div className="platform-top">
            <div>
              <p className="caption-3 accent">{tr("The platform")}</p>
              <h2 className="heading-2 narrow">{tr("Built around the clock that every organ carries.")}</h2>
              <div className="clocks" aria-label={tr("Maximum cold ischaemia time by organ")}>
                {ORGAN_CLOCKS.map(([o, h]) => (
                  <div key={o} className="clock">
                    <ViabilityRing hoursLeft={h} maxHours={36} size={72} label={tr("{0}: {1} hours", o.toLowerCase(), h)} />
                    <span className="caption-4 row-gap small"><OrganIcon organ={o} size={16} />{o.charAt(0) + o.slice(1).toLowerCase()}</span>
                  </div>
                ))}
              </div>
            </div>
            <OfferMonitor />
          </div>
          <div className="benefits">
            {BENEFITS.map(({ icon: Icon, title, text }) => (
              <article key={title} className="benefit">
                <span className="icon-tile"><Icon size={24} weight="duotone" aria-hidden /></span>
                <h3 className="heading-6">{title}</h3>
                <p className="body-6 muted">{text}</p>
              </article>
            ))}
          </div>
        </Reveal>

        {/* 4. Tagline reveal (mandatory) */}
        <section className="block tagline-wrap" aria-label={tr("Our promise")}>
          <TaglineReveal lines={[tr("Every organ has a clock."), tr("Every patient has a place in line."), tr("We protect both.")]} />
        </section>

        {/* 5. How it works */}
        <Reveal as="section" className="block" id="how">
          <p className="caption-3 accent">{tr("How it works")}</p>
          <h2 className="heading-2 narrow">{tr("Three steps to go live.")}</h2>
          <ol className="steps">
            {STEPS.map(({ icon: Icon, title, text }, i) => (
              <li key={title} className="step">
                <div className="step-head">
                  <span className="step-n mono">0{i + 1}</span>
                  <Icon size={24} weight="duotone" aria-hidden className="accent" />
                </div>
                <h3 className="heading-6">{title}</h3>
                <p className="body-6 muted">{text}</p>
              </li>
            ))}
          </ol>
          <p className="body-5 muted">
            {trn("Want to see it working first? {0} and sign in as any role with one click.", { 0: <Link className="tlink" to="/login/staff">{tr("Open the hospital sandbox")}</Link> })}
          </p>
        </Reveal>

        {/* 6. Proof */}
        <Reveal as="section" className="block" id="proof">
          <p className="caption-3 accent">{tr("Live from the network")}</p>
          <h2 className="heading-2 narrow">{tr("Numbers you can check, not claims.")}</h2>
          <LiveProof />
          <p className="caption-5 muted">{tr("Figures come live from this deployment. This build runs on fictional demonstration data.")}</p>
          <div className="standards" aria-label={tr("Standards")}>
            {[tr("THOTA 1994 and Rules 2014"), tr("NOTTO allocation principles"), tr("ABDM: ABHA, HPR and HFR"), tr("DPDP Act 2023"), tr("FHIR ready data model")].map((x) => (
              <span key={x} className="chip2 caption-1"><ShieldCheck size={16} aria-hidden className="accent" />{x}</span>
            ))}
          </div>
        </Reveal>

        {/* 7. Safeguards */}
        <Reveal as="section" className="block" id="safeguards">
          <p className="caption-3 accent">{tr("Safeguards")}</p>
          <h2 className="heading-2 narrow">{tr("Built so that no one can bend it.")}</h2>
          <div className="safe-grid">
            {SAFEGUARDS.map(({ icon: Icon, title, text }) => (
              <article key={title} className="safe">
                <Icon size={24} weight="duotone" aria-hidden className="accent" />
                <div>
                  <h3 className="title-3">{title}</h3>
                  <p className="body-6 muted">{text}</p>
                </div>
              </article>
            ))}
          </div>
        </Reveal>

        {/* 8. FAQ */}
        <Reveal as="section" className="block" id="faq">
          <p className="caption-3 accent">{tr("Questions hospitals ask")}</p>
          <h2 className="heading-2 narrow">{tr("Frequently asked questions.")}</h2>
          <Faq items={FAQ} />
          <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }} />
        </Reveal>

        {/* 9. Risk reversal + 10. Final CTA (identical to the hero) */}
        <Reveal as="section" className="block final" id="apply">
          <ul className="assurances">
            {[tr("Free to apply"), tr("Keep your hospital information system"), tr("Your administrator controls every account"), tr("Practise in the sandbox before go live")].map((x) => (
              <li key={x} className="caption-1"><CheckCircle size={16} weight="fill" aria-hidden className="accent" />{x}</li>
            ))}
          </ul>
          <h2 className="heading-2 narrow center">{tr("Bring your hospital onto the state transplant network.")}</h2>
          <div className="hero2-cta center">
            <Link className="pbtn primary lg" to="/hospitals/apply">
              {tr("Apply to join the network")}{" "}<ArrowRight size={18} weight="bold" aria-hidden />
            </Link>
            <p className="caption-2 muted">{tr("Free to apply. Your SOTTO verifies your HFR ID and THOTA registration.")}</p>
          </div>
          <p className="caption-2 muted center">{trn("Not a hospital? {0}.", { 0: <Link className="tlink" to="/login/citizen">{tr("Pledge to donate your organs")}</Link> })}</p>
        </Reveal>
      </div>
    </PublicLayout>
  );
}
