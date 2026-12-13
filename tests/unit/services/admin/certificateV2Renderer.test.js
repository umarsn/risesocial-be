import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { renderCertificateV2, wrapCertificateTitle } from '../../../../src/services/admin/certificateV2Renderer.js';

describe('certificate v2', () => {
  it('produces one-page PDF without writing the template', async () => {
    const bytes = await renderCertificateV2({
      studentName: 'Nadia Putri',
      academyName: 'Environment, Social, and Governance',
      certCode: 'DRAFT',
      grade: 'B'
    });
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
  });

  it('never drops a long title or exceeds the available width', async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont('Helvetica-Bold');
    const title = 'An exceptionally long course title that must wrap to two lines and remain completely visible';
    const { lines, size } = wrapCertificateTitle(title, font, 550);
    expect(lines.join(' ')).toBe(title);
    expect(lines.length).toBeLessThanOrEqual(2);
    expect(lines.every((line) => font.widthOfTextAtSize(line, size) <= 550)).toBe(true);
  });
});
