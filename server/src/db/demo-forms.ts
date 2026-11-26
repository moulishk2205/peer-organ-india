import PDFDocument from 'pdfkit';

/**
 * Fictional, filled-in statutory forms for the demonstration database, so the AI form checker
 * has something realistic to read. Layout follows THOTA Rules 2014 Form 10 and Form 8 in spirit;
 * it is not a reproduction of the gazette text.
 */
type Member = { name: string; designation: string; signed: boolean };

const toBuffer = (draw: (doc: PDFKit.PDFDocument) => void) =>
  new Promise<Buffer>((resolve) => {
    const doc = new PDFDocument({ size: 'A4', margin: 56 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c as Buffer));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    draw(doc);
    doc.end();
  });

const ist = (d: Date) => {
  const t = new Date(d.getTime() + 5.5 * 3600_000);
  return `${String(t.getUTCDate()).padStart(2, '0')}/${String(t.getUTCMonth() + 1).padStart(2, '0')}/${t.getUTCFullYear()} at ${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')} hrs`;
};

function header(doc: PDFKit.PDFDocument, form: string, title: string, hospital: string) {
  doc.font('Helvetica').fontSize(9).fillColor('#555').text('DEMONSTRATION DOCUMENT · FICTIONAL PATIENT', { align: 'right' });
  doc.moveDown(0.5).fillColor('#111').font('Helvetica-Bold').fontSize(13).text(form, { align: 'center' });
  doc.font('Helvetica').fontSize(9).text('[See Rule 5(4) of the Transplantation of Human Organs and Tissues Rules, 2014]', { align: 'center' });
  doc.moveDown(0.4).font('Helvetica-Bold').fontSize(12).text(title, { align: 'center' });
  doc.moveDown(0.4).font('Helvetica').fontSize(10).text(hospital, { align: 'center' });
  doc.moveDown(1);
}

function field(doc: PDFKit.PDFDocument, label: string, value: string) {
  doc.font('Helvetica').fontSize(10).fillColor('#333').text(`${label}: `, { continued: true }).font('Helvetica-Bold').fillColor('#111').text(value);
  doc.moveDown(0.25);
}

export function form10Pdf(p: { hospital: string; patientRef: string; name: string; age: number; sex: string; cause: string; test1: Date; test2: Date | null; members: Member[] }) {
  return toBuffer((doc) => {
    header(doc, 'FORM 10', 'Certificate of Brain-Stem Death by the Board of Medical Experts', p.hospital);
    field(doc, 'Name of the patient', p.name);
    field(doc, 'Hospital number', p.patientRef);
    field(doc, 'Age', `${p.age} years`);
    field(doc, 'Sex', p.sex === 'M' ? 'Male' : p.sex === 'F' ? 'Female' : 'Other');
    field(doc, 'Cause of brain injury', p.cause);
    doc.moveDown(0.6).font('Helvetica').fontSize(10).fillColor('#111').text('We, the undersigned, hereby certify that we examined the above patient and that the following preconditions were met: the patient is in deep coma, on a ventilator, with a known and irreversible cause; reversible causes (drugs, hypothermia, metabolic and endocrine disturbance) were excluded.', { align: 'justify' });
    doc.moveDown(0.6).font('Helvetica-Bold').text('Findings (both examinations)');
    doc.font('Helvetica');
    for (const line of ['Pupils fixed and unresponsive to light', 'Corneal reflexes absent', 'Oculo-cephalic and vestibulo-ocular reflexes absent', 'No motor response within the cranial nerve distribution', 'Gag and cough reflexes absent', 'Apnoea test: no respiratory effort at PaCO2 above 60 mmHg']) doc.text(`•  ${line}`);
    doc.moveDown(0.6);
    field(doc, 'First examination', ist(p.test1));
    field(doc, 'Second examination', p.test2 ? ist(p.test2) : '________________');
    doc.moveDown(0.6).font('Helvetica-Bold').fontSize(10).text('Board of Medical Experts');
    doc.moveDown(0.3);
    const top = doc.y;
    p.members.forEach((m, i) => {
      const x = 56 + (i % 2) * 250;
      const y = top + Math.floor(i / 2) * 64;
      doc.font('Helvetica').fontSize(9).fillColor('#333').text(m.designation, x, y, { width: 230 });
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#111').text(m.name, x, y + 12, { width: 230 });
      if (m.signed) doc.font('Helvetica-Oblique').fontSize(14).fillColor('#1d3f8a').text(m.name.replace(/^Dr\.\s*/, '').split(' ').map((w) => w[0]).join('.') + '. ~~~', x, y + 28);
      else doc.font('Helvetica').fontSize(9).fillColor('#999').text('(signature) ____________________', x, y + 32);
    });
    doc.fillColor('#111');
  });
}

export function form8Pdf(p: { hospital: string; name: string; age: number; sex: string; consenter: string; relation: string; organs: string[]; when: Date }) {
  return toBuffer((doc) => {
    header(doc, 'FORM 8', 'Declaration and Consent by the Person Lawfully in Possession of the Body', p.hospital);
    field(doc, 'Name of the deceased', p.name);
    field(doc, 'Age / Sex', `${p.age} years / ${p.sex === 'M' ? 'Male' : p.sex === 'F' ? 'Female' : 'Other'}`);
    field(doc, 'Name of the person giving consent', p.consenter);
    field(doc, 'Relationship to the deceased', p.relation);
    doc.moveDown(0.6).font('Helvetica').fontSize(10).fillColor('#111').text('I, the person lawfully in possession of the body, having been informed that brain-stem death has been certified, hereby give my consent for the removal of the following organs and tissues for therapeutic purposes, without any payment or reward:', { align: 'justify' });
    doc.moveDown(0.5);
    for (const o of p.organs) doc.font('Helvetica-Bold').text(`☑  ${o.charAt(0) + o.slice(1).toLowerCase()}`);
    doc.moveDown(0.8);
    field(doc, 'Date and time', ist(p.when));
    doc.moveDown(1.2).font('Helvetica-Oblique').fontSize(14).fillColor('#1d3f8a').text(`${p.consenter.split(' ')[0]} ~~~`);
    doc.font('Helvetica').fontSize(9).fillColor('#333').text('Signature of the person giving consent');
    doc.moveDown(1).font('Helvetica-Oblique').fontSize(14).fillColor('#1d3f8a').text('A. Joseph ~~~');
    doc.font('Helvetica').fontSize(9).fillColor('#333').text('Witness: Transplant coordinator');
    doc.fillColor('#111');
  });
}
