import { previewPlacementCertificate, issuePlacementCertificate, downloadPlacementCertificate } from '../../services/admin/placementCertificateService.js';
import { previewPlacementCertificateSchema, issuePlacementCertificateSchema } from '../../schemas/admin/placementCertificateSchemas.js';
import { gradeForFinalScore } from '../../utils/certificateGrade.js';
import { successResponse } from '../../utils/response.js';
import { adminPlacementController } from '../../controllers/admin/placementController.js';
import { dropPlacementSchema } from '../../schemas/admin/placementSchemas.js';
import { adminMiddleware } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/permissionMiddleware.js';

async function validateCertificateBody(request) {
  const body = request.body;
  const keys = ['assignments', 'case_study', 'final_test', 'final_score'];
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some((key) => key !== 'grades' && key !== 'grade') ||
      !body.grades || typeof body.grades !== 'object' || Array.isArray(body.grades) ||
      Object.entries(body.grades).some(([key, value]) => !keys.includes(key) || typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) ||
      !Object.hasOwn(body, 'grade') || body.grade !== gradeForFinalScore(body.grades.final_score)) {
    const error = new Error('Invalid certificate grades');
    error.statusCode = 400;
    throw error;
  }
}

export default async function cohortPlacementRoutes(fastify) {
  fastify.addHook('preHandler', adminMiddleware);

  const EDIT = requirePermission('admin.cohort', 'EDITOR');

  fastify.post('/:id/certificate/preview', {
    schema: previewPlacementCertificateSchema, preValidation: validateCertificateBody, preHandler: EDIT,
    handler: async (request, reply) => {
      const pdf = await previewPlacementCertificate(Number(request.params.id), request.body.grades, request.body.grade);
      return reply.header('Cache-Control', 'no-store').type('application/pdf').send(Buffer.from(pdf));
    },
  });

  fastify.post('/:id/certificate', {
    schema: issuePlacementCertificateSchema, preValidation: validateCertificateBody, preHandler: EDIT,
    handler: async (request, reply) => {
      const certificate = await issuePlacementCertificate(Number(request.params.id), request.body.grades, request.body.grade);
      return reply.status(201).send(successResponse(certificate, 'Certificate generated successfully'));
    },
  });

  fastify.get('/:id/certificate/download', {
    preHandler: EDIT,
    handler: async (request, reply) => {
      const id = Number(request.params.id);
      if (!Number.isSafeInteger(id) || id < 1) return reply.code(400).send({ message: 'Invalid placement id' });
      const pdf = await downloadPlacementCertificate(id);
      return reply.header('Cache-Control', 'no-store').header('Content-Disposition', `attachment; filename="certificate-${id}.pdf"`).type('application/pdf').send(pdf);
    },
  });

  fastify.post('/:id/drop', {
    schema: dropPlacementSchema,
    preHandler: requirePermission('admin.cohort', 'EDITOR'),
    handler: adminPlacementController.dropPlacement,
  });
}
