import PDFDocument from 'pdfkit';

/** Renders an e-signed Form 8 or Form 10 with a signature panel and the content hash on every page. */
type Sig = { signer_kind: string; signer_name: string; designation: string | null; method: string | null; signed_at: string | Date | null; aadhaar_last4: string | null; attestation: { mac?: string } | null };

const ist = (d: string | Date) => {
  const t = new Date(new Date(d).getTime() + 5.5 * 3600_000);
  return `${String(t.getUTCDate()).padStart(2, '0')}/${String(t.getUTCMonth() + 1).padStart(2, '0')}/${t.getUTCFullYear()} ${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')} IST`;
};
const METHOD: Record<string, string> = {
  MOBILE_OTP: 'One-time password to registered mobile',
  AADHAAR_ESIGN: 'Aadhaar eSign',
  STAFF_PASSWORD: 'Platform sign-in password',
  STAFF_TOTP: 'Authenticator app code',
};
const nice = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');

export function renderSignedForm(form: 'FORM_8' | 'FORM_10', p: any, sigs: Sig[], meta: { requestNo: string; payloadHash: string; completedAt: Date }) {
  return new Promise<Buffer>((resolve) => {
    const doc = new PDFDocument({ size: 'A4', margin: 56, bufferPages: true, info: { Title: `${form === 'FORM_8' ? 'Form 8' : 'Form 10'} ${p.caseNo}`, Author: 'Peer Organ India' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c as Buffer));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    const field = (label: string, value: string) => {
      doc.font('Helvetica').fontSize(10).fillColor('#444').text(`${label}: `, { continued: true }).font('Helvetica-Bold').fillColor('#111').text(value);
      doc.moveDown(0.2);
    };

    doc.font('Helvetica-Bold').fontSize(13).fillColor('#111').text(form === 'FORM_8' ? 'FORM 8' : 'FORM 10', { align: 'center' });
    doc.font('Helvetica').fontSize(9).text('[Transplantation of Human Organs and Tissues Rules, 2014]', { align: 'center' });
    doc.moveDown(0.3).font('Helvetica-Bold').fontSize(12).text(form === 'FORM_8' ? 'Declaration and consent by the person lawfully in possession of the body' : 'Certificate of brain-stem death by the Board of Medical Experts', { align: 'center' });
    doc.moveDown(0.3).font('Helvetica').fontSize(10).text(`${p.hospital.name}${p.hospital.city ? `, ${p.hospital.city}` : ''}`, { align: 'center' });
    doc.fontSize(8).fillColor('#666').text(`Signed electronically · ${meta.requestNo} · case ${p.caseNo}`, { align: 'center' });
    doc.moveDown(1).fillColor('#111');

    if (form === 'FORM_8') {
      field('Name of the deceased', p.deceased.name ?? 'Not recorded');
      field('Age / sex', `${p.deceased.age} years / ${nice(p.deceased.sexLabel)}`);
      field('Person giving consent', p.consenter.name);
      field('Relationship to the deceased', p.consenter.relationship);
      field('Grief counsellor', p.counsellor);
      doc.moveDown(0.5).font('Helvetica').fontSize(10).text(p.declaration, { align: 'justify' });
      doc.moveDown(0.5).font('Helvetica-Bold').text('Consent given for:');
      doc.font('Helvetica').text([...p.organs, ...p.tissues].map(nice).join(', ') || 'None');
    } else {
      field('Name of the patient', p.patient.name ?? 'Not recorded');
      field('Hospital number', p.patient.ref ?? '—');
      field('Age / sex', `${p.patient.age} years / ${nice(p.patient.sexLabel)}`);
      field('Cause of brain injury', p.patient.cause ?? '—');
      doc.moveDown(0.5).font('Helvetica').fontSize(10).text('We, the Board of Medical Experts, certify that we examined the patient on two occasions as recorded below, that the preconditions for brain-stem death testing were met, and that all brain-stem reflexes were absent with a positive apnoea test.', { align: 'justify' });
      doc.moveDown(0.5);
      for (const t of p.tests) {
        doc.font('Helvetica-Bold').text(`Examination ${t.testNo}: ${ist(t.at)}`);
        doc.font('Helvetica').fontSize(9).text(t.findings.join(' · '));
        doc.fontSize(10).moveDown(0.3);
      }
      doc.text(`Interval between examinations: ${p.intervalHours.toFixed(1)} hours (minimum 6).`);
    }

    doc.moveDown(1).font('Helvetica-Bold').fontSize(11).text('Signatures');
    doc.moveDown(0.3);
    for (const s of sigs) {
      const y = doc.y;
      doc.rect(56, y, 483, 54).lineWidth(0.6).stroke('#9aa5a1');
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#111').text(s.signer_name, 66, y + 8, { width: 260 });
      doc.font('Helvetica').fontSize(8).fillColor('#444').text(s.designation ?? nice(s.signer_kind), 66, y + 22, { width: 260 });
      doc.text(s.signed_at ? `Signed ${ist(s.signed_at)}` : 'Not signed', 66, y + 34, { width: 260 });
      doc.text(`${METHOD[s.method ?? ''] ?? '—'}${s.aadhaar_last4 ? ` (Aadhaar XXXX XXXX ${s.aadhaar_last4})` : ''}`, 330, y + 8, { width: 200 });
      doc.font('Courier').fontSize(7).fillColor('#666').text(`attestation ${String(s.attestation?.mac ?? '').slice(0, 24)}…`, 330, y + 34, { width: 200 });
      doc.x = 56;
      doc.y = y + 62;
    }
    doc.moveDown(0.5).font('Helvetica').fontSize(8).fillColor('#444').text(`Completed ${ist(meta.completedAt)}. Every signature attests to the content hash below. Any change to the form content produces a different hash.`, 56);

    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.font('Courier').fontSize(7).fillColor('#666').text(`SHA-256 of signed content: ${meta.payloadHash}`, 56, doc.page.height - 40, { width: 483, align: 'center', lineBreak: false });
    }
    doc.end();
  });
}
