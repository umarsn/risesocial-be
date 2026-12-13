import { afterEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
const service = vi.hoisted(() => ({ preview: vi.fn(), issue: vi.fn(), download: vi.fn() }));
vi.mock('../../../../src/middleware/auth.js', () => ({ adminMiddleware: async (request, reply) => { if (!request.headers.authorization) return reply.code(401).send(); } }));
vi.mock('../../../../src/middleware/permissionMiddleware.js', () => ({ requirePermission: () => async (request, reply) => { if (request.headers['x-test-role'] !== 'editor') return reply.code(403).send(); } }));
vi.mock('../../../../src/controllers/admin/placementController.js', () => ({ adminPlacementController: { dropPlacement: vi.fn() } }));
vi.mock('../../../../src/services/admin/placementCertificateService.js', () => ({ previewPlacementCertificate: service.preview, issuePlacementCertificate: service.issue, downloadPlacementCertificate: service.download }));
const { default: routes } = await import('../../../../src/routes/admin/cohortPlacementRoutes.js');
let app;
afterEach(async () => { if (app) await app.close(); vi.clearAllMocks(); });
async function setup() { app = Fastify({ logger: false }); await app.register(routes, { prefix: '/admin/cohort-placements' }); await app.ready(); }
const headers = { authorization: 'Bearer test', 'x-test-role': 'editor' };
const url = '/admin/cohort-placements/4/certificate/preview';

describe('placement certificate routes', () => {
  it('requires authentication and editor permission', async () => {
    await setup();
    expect((await app.inject({ method: 'POST', url, payload: { grades: {}, grade: null } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url, headers: { authorization: 'Bearer test', 'x-test-role': 'viewer' }, payload: { grades: {}, grade: null } })).statusCode).toBe(403);
  });
  it('rejects invalid scores or a grade inconsistent with the manual final score', async () => {
    await setup();
    for (const payload of [{ grades: { final_score: 101 }, grade: 'A' }, { grades: { final_score: '90' }, grade: 'A' }, { grades: { final_score: 89 }, grade: 'A' }, { grades: {}, grade: 'A' }, { grades: { assignments: -1 }, grade: null }]) {
      expect((await app.inject({ method: 'POST', url, headers, payload })).statusCode).toBe(400);
    }
    expect(service.preview).not.toHaveBeenCalled();
  });
  it('previews a manual score as uncached PDF bytes', async () => {
    await setup(); service.preview.mockResolvedValue(Buffer.from('%PDF'));
    const response = await app.inject({ method: 'POST', url, headers, payload: { grades: { assignments: 20, final_score: 90 }, grade: 'A' } });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('application/pdf');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(service.preview).toHaveBeenCalledWith(4, { assignments: 20, final_score: 90 }, 'A');
    expect(service.issue).not.toHaveBeenCalled();
  });
  it('issues the exact manual score and grade', async () => {
    await setup(); service.issue.mockResolvedValue({ id: 42, certificate_code: '042/RISE/XII/2026' });
    const response = await app.inject({ method: 'POST', url: '/admin/cohort-placements/4/certificate', headers, payload: { grades: { final_score: 85 }, grade: 'B' } });
    expect(response.statusCode).toBe(201);
    expect(service.issue).toHaveBeenCalledWith(4, { final_score: 85 }, 'B');
  });
  it('downloads the issued PDF as an attachment', async () => {
    await setup(); service.download.mockResolvedValue(Buffer.from('%PDF'));
    const response = await app.inject({ method: 'GET', url: '/admin/cohort-placements/4/certificate/download', headers });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-disposition']).toContain('attachment');
  });
});
