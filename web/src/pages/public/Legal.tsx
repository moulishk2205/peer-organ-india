import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { PublicLayout } from '../../components/PublicLayout';
import { tr } from '../../lib/i18n';

/**
 * Privacy policy and terms. They describe what the software actually does; the operating
 * authority must review the wording with its legal team before go live.
 */
export function Privacy() {
  useEffect(() => {
    document.title = tr("Privacy policy · Peer Organ India");
  }, []);
  return (
    <PublicLayout>
      <article className="doc">
        <p className="caption-3" style={{ color: 'var(--lp-accent)' }}>{tr("Draft for legal review")}</p>
        <h1 className="heading-3">{tr("Privacy policy")}</h1>
        <p className="body-3">{tr("Peer Organ India processes personal data to coordinate organ donation and transplantation under the Transplantation of Human Organs and Tissues Act 1994, and in line with the Digital Personal Data Protection Act 2023.")}</p>
        <h2 className="heading-6">{tr("What we collect")}</h2>
        <ul className="body-3">
          <li>{tr("Citizens: mobile number, name, date of birth, sex, district, ABHA number, and the last four digits of Aadhaar. The full Aadhaar number is never stored; only a keyed fingerprint is kept to stop duplicate accounts.")}</li>
          <li>{tr("Pledges: organs and tissues pledged, a family member to inform, and optional faith and last rites preferences used only for counselling and care.")}</li>
          <li>{tr("Patients and donors: clinical data entered by the treating hospital that is needed for matching, transport and follow up.")}</li>
          <li>{tr("Hospital staff: name, work email, mobile, professional registry ID, role and sign in history.")}</li>
        </ul>
        <h2 className="heading-6">{tr("How it is used and who can see it")}</h2>
        <ul className="body-3">
          <li>{tr("Each hospital sees only its own patients. During an organ offer, partner hospitals see clinical donor data without identity.")}</li>
          <li>{tr("Patients never see donor details or their rank. Donor families see only updates that the hospital chooses to publish.")}</li>
          <li>{tr("Faith and care preferences are never used for allocation.")}</li>
          <li>{tr("Every access and change is written to a tamper evident audit log.")}</li>
        </ul>
        <h2 className="heading-6">{tr("AI services")}</h2>
        <p className="body-3">{tr("The assistant and clinical review use Google Gemini. Only text without names, record numbers, phone numbers, Aadhaar or ABHA numbers is sent, and the AI never decides eligibility or ranking.")}</p>
        <h2 className="heading-6">{tr("Cookies")}</h2>
        <p className="body-3">{tr("We use one essential cookie to keep you signed in. There is no advertising or tracking cookie.")}</p>
        <h2 className="heading-6">{tr("Your rights")}</h2>
        <p className="body-3">{tr("You can view and update your pledge, revoke it at any time, and ask the State authority for access to or correction of your data. Records required by law are kept for the period the law requires.")}</p>
        <p className="body-6" style={{ marginTop: 32 }}><Link className="tlink" to="/">{tr("Back to home")}</Link></p>
      </article>
    </PublicLayout>
  );
}

export function Terms() {
  useEffect(() => {
    document.title = tr("Terms of use · Peer Organ India");
  }, []);
  return (
    <PublicLayout>
      <article className="doc">
        <p className="caption-3" style={{ color: 'var(--lp-accent)' }}>{tr("Draft for legal review")}</p>
        <h1 className="heading-3">{tr("Terms of use")}</h1>
        <h2 className="heading-6">{tr("For hospitals and staff")}</h2>
        <ul className="body-3">
          <li>{tr("Access is by invitation only, for the role your administrator assigns. Do not share accounts, passwords or authenticator codes.")}</li>
          <li>{tr("Use emergency access only for a genuine clinical need. Every use is alerted and reviewed.")}</li>
          <li>{tr("Clinical decisions remain with the treating and transplant teams. Rankings follow the published state policy; AI output is advisory.")}</li>
        </ul>
        <h2 className="heading-6">{tr("For citizens")}</h2>
        <ul className="body-3">
          <li>{tr("A pledge records your wish. At the time of donation, your family is still asked for consent.")}</li>
          <li>{tr("Buying, selling or offering payment for organs is a crime under THOTA and is reported to the authorities.")}</li>
        </ul>
        <h2 className="heading-6">{tr("This build")}</h2>
        <p className="body-3">{tr("This deployment runs on fictional demonstration data. Identity checks use test adapters until government credentials are issued.")}</p>
        <p className="body-6" style={{ marginTop: 32 }}><Link className="tlink" to="/">{tr("Back to home")}</Link></p>
      </article>
    </PublicLayout>
  );
}

export function NotFound() {
  useEffect(() => {
    document.title = tr("Page not found · Peer Organ India");
  }, []);
  return (
    <PublicLayout>
      <section className="notfound">
        <div>
          <p className="code heading-5">404</p>
          <h1 className="heading-3" style={{ margin: '8px 0 16px' }}>{tr("This page has flatlined.")}</h1>
          <p className="body-3" style={{ color: 'var(--lp-muted)', marginBottom: 24 }}>{tr("The address may be mistyped, or the page may have moved.")}</p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
            <Link className="pbtn primary" to="/">{tr("Back to home")}</Link>
            <Link className="pbtn" to="/login/staff">{tr("Staff sign in")}</Link>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}
