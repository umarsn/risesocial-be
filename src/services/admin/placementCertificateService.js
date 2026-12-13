import fs from 'fs-extra';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import prisma from '../../config/database.js';
import { formatCertificateCode } from '../../utils/certificateHelpers.js';
import { normalizeCertificateGrades } from '../../utils/certificateGrade.js';
import { renderCertificateV2 } from './certificateV2Renderer.js';
import { toFileUrl } from '../../utils/response.js';

const certificateDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../uploads/certificates');

async function placementOrThrow(id, client = prisma) {
  const placement = await client.cohortPlacement.findUnique({
    where: { id },
    include: { user: true, academy: true, cohort: true, certificate: true }
  });
  if (!placement) {
    const error = new Error('Placement not found');
    error.statusCode = 404;
    throw error;
  }
  return placement;
}

function certificateData(placement, code, grade) {
  return {
    studentName: [placement.user.first_name, placement.user.last_name].filter(Boolean).join(' ').trim(),
    academyName: placement.academy.title,
    certCode: code,
    grade
  };
}

export async function previewPlacementCertificate(id, grades, grade) {
  const placement = await placementOrThrow(id);
  const code = placement.certificate?.certificate_code ?? formatCertificateCode('DRAFT', new Date());
  return renderCertificateV2(certificateData(placement, code, grade));
}

export async function downloadPlacementCertificate(id) {
  const placement = await placementOrThrow(id);
  const filePath = placement.certificate?.file_path;
  const resolved = filePath && path.resolve(path.dirname(certificateDir), filePath);
  if (!resolved || !resolved.startsWith(`${certificateDir}${path.sep}`)) {
    const error = new Error('Certificate not found');
    error.statusCode = 404;
    throw error;
  }
  try {
    return await fs.readFile(resolved);
  } catch (error) {
    if (error.code === 'ENOENT') error.statusCode = 404;
    throw error;
  }
}

export async function issuePlacementCertificate(id, grades, grade) {
  grades = normalizeCertificateGrades(grades);
  const transcript = {
    assignments: grades.assignments ?? null,
    case_study: grades.case_study ?? null,
    final_test: grades.final_test ?? null,
    final_score: grades.final_score ?? null,
    grade
  };
  let createdPath;
  let createdRelativePath;
  let placement;
  let certificate;
  try {
    certificate = await prisma.$transaction(async (tx) => {
      const [lock] = await tx.$queryRaw`SELECT pg_try_advisory_xact_lock(7412, ${id}::integer) AS locked`;
      if (!lock?.locked) {
        const error = new Error('Certificate issuance is already in progress');
        error.statusCode = 409;
        throw error;
      }
      await tx.$queryRaw`SELECT id FROM cohort_placements WHERE id = ${id} FOR UPDATE`;
      placement = await placementOrThrow(id, tx);
      if (placement.certificate && !Object.prototype.hasOwnProperty.call(placement.certificate.grades_transcript ?? {}, 'grade')) {
        const error = new Error('Legacy certificates cannot be updated');
        error.statusCode = 409;
        throw error;
      }
      const studentName = [placement.user.first_name, placement.user.last_name].filter(Boolean).join(' ').trim();
      let record = placement.certificate;
      if (!record) {
        record = await tx.cohortCertificate.create({
          data: {
            academy_id: placement.academy_id,
            cohort_id: placement.cohort_id,
            placement_id: id,
            user_id: placement.user_id,
            certificate_code: `PENDING-${randomUUID()}`,
            student_name: studentName,
            academy_title: placement.academy.title,
            cohort_name: placement.cohort.name,
            grades_transcript: transcript
          }
        });
      }
      const code = placement.certificate?.certificate_code ?? formatCertificateCode(record.id, record.created_at);
      const bytes = await renderCertificateV2(certificateData(placement, code, grade));
      const directory = path.join(certificateDir, String(placement.cohort_id));
      await fs.ensureDir(directory);
      const filename = `${randomUUID()}.pdf`;
      createdPath = path.join(directory, filename);
      createdRelativePath = `certificates/${placement.cohort_id}/${filename}`;
      await fs.writeFile(createdPath, bytes, { flag: 'wx' });
      return tx.cohortCertificate.update({
        where: { id: record.id },
        data: {
          certificate_code: code,
          file_path: createdRelativePath,
          student_name: studentName,
          academy_title: placement.academy.title,
          cohort_name: placement.cohort.name,
          grades_transcript: transcript
        }
      });
    }, { timeout: 30000 });
  } catch (error) {
    if (createdPath) {
      // A commit error can be ambiguous; only remove a file after confirming no record references it.
      const referenced = await prisma.cohortCertificate.findFirst({ where: { file_path: createdRelativePath } })
        .catch(() => undefined);
      if (referenced === null) await fs.remove(createdPath).catch(() => {});
    }
    throw error;
  }

  const certificateUrl = toFileUrl(certificate.file_path);
  return { ...certificate, file_url: certificateUrl };
}
