const params = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'integer', minimum: 1 } }
};
const body = {
  type: 'object',
  required: ['grades', 'grade'],
  additionalProperties: false,
  properties: {
    grades: {
      type: 'object',
      additionalProperties: false,
      properties: {
        assignments: { type: 'number', minimum: 0, maximum: 100 },
        case_study: { type: 'number', minimum: 0, maximum: 100 },
        final_test: { type: 'number', minimum: 0, maximum: 100 },
        final_score: { type: 'number', minimum: 0, maximum: 100 }
      }
    },
    grade: { type: ['string', 'null'], enum: ['A', 'B', 'C', 'D', null] }
  }
};

export const previewPlacementCertificateSchema = {
  tags: ['Admin - Cohort Certificates'],
  summary: 'Preview a student certificate PDF',
  security: [{ bearerAuth: [] }],
  params,
  body
};

export const issuePlacementCertificateSchema = {
  tags: ['Admin - Cohort Certificates'],
  summary: 'Issue a student certificate',
  security: [{ bearerAuth: [] }],
  params,
  body
};
