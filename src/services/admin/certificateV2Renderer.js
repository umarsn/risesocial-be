import fs from 'fs-extra';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

const certificateDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets/certificates');
const templatePath = path.join(certificateDir, 'template_v2.pdf');
const fontPath = path.join(certificateDir, 'OpenSans-Bold.ttf');

function fitSize(text, font, maxWidth, initialSize) {
  return Math.min(initialSize, initialSize * maxWidth / Math.max(font.widthOfTextAtSize(text, initialSize), maxWidth));
}

export function wrapCertificateTitle(title, font, maxWidth) {
  const words = title.trim().split(/\s+/);
  const single = words.join(' ');
  if (font.widthOfTextAtSize(single, 43) <= maxWidth) return { lines: [single], size: 43 };
  if (words.length === 1) return { lines: [single], size: fitSize(single, font, maxWidth, 43) };

  let lines = [single];
  let width = Infinity;
  for (let i = 1; i < words.length; i++) {
    const candidate = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
    const widest = Math.max(...candidate.map((line) => font.widthOfTextAtSize(line, 35)));
    if (widest < width) { lines = candidate; width = widest; }
  }
  return { lines, size: Math.min(35, 35 * maxWidth / Math.max(width, maxWidth)) };
}

export async function renderCertificateV2({ studentName, academyName, certCode, grade }) {
  const [templateBytes, fontBytes] = await Promise.all([fs.readFile(templatePath), fs.readFile(fontPath)]);
  const document = await PDFDocument.load(templateBytes);
  document.registerFontkit(fontkit);
  const font = await document.embedFont(fontBytes, { subset: true });
  const page = document.getPage(0);
  const black = rgb(0, 0, 0);
  const blue = rgb(37 / 255, 152 / 255, 205 / 255);
  const title = wrapCertificateTitle(academyName, font, 590);
  page.drawText(`NO: ${certCode}`, { x: 118, y: 505, size: fitSize(`NO: ${certCode}`, font, 270, 13), font, color: black });
  page.drawText(studentName, { x: 118, y: 384, size: fitSize(studentName, font, 545, 36), font, color: black });
  title.lines.forEach((line, i) => page.drawText(line, {
    x: 118, y: (title.lines.length === 1 ? 281 : 303) - i * 39,
    size: title.size, font, color: blue
  }));
  const gradeText = grade ?? '—';
  page.drawText(gradeText, { x: 742 - font.widthOfTextAtSize(gradeText, 64) / 2, y: 447, size: 64, font, color: black });
  return document.save();
}
