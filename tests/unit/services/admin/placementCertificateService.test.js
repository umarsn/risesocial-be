import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => {
  const tx = { $queryRaw: vi.fn(), cohortPlacement: { findUnique: vi.fn() }, cohortCertificate: { create: vi.fn(), update: vi.fn() } };
  return { tx, prisma: { cohortPlacement: { findUnique: vi.fn() }, cohortCertificate: { findFirst: vi.fn() }, $transaction: vi.fn() }, fs: { ensureDir: vi.fn(), writeFile: vi.fn(), remove: vi.fn(), readFile: vi.fn() }, render: vi.fn(), send: vi.fn(), capture: vi.fn() };
});
vi.mock('../../../../src/config/database.js', () => ({ default: mocks.prisma }));
vi.mock('fs-extra', () => ({ default: mocks.fs }));
vi.mock('../../../../src/services/admin/certificateV2Renderer.js', () => ({ renderCertificateV2: mocks.render }));
vi.mock('../../../../src/services/shared/emailService.js', () => ({ emailService: { sendCertificateReady: mocks.send } }));
vi.mock('../../../../src/config/posthog.js', () => ({ default: { captureException: mocks.capture } }));
const { previewPlacementCertificate, issuePlacementCertificate, downloadPlacementCertificate } = await import('../../../../src/services/admin/placementCertificateService.js');
const placement = { id: 4, cohort_id: 2, academy_id: 3, user_id: 9, user: { first_name: 'Ayu', last_name: 'Sari', email: 'ayu@example.com' }, academy: { title: 'Carbon Accounting' }, cohort: { name: 'Cohort 5' }, certificate: null };
const record = { id: 42, created_at: new Date('2026-12-13T00:00:00Z') };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.prisma.cohortPlacement.findUnique.mockResolvedValue(placement);
  mocks.tx.$queryRaw.mockResolvedValue([{ locked: true }]);
  mocks.tx.cohortPlacement.findUnique.mockResolvedValue(placement);
  mocks.tx.cohortCertificate.create.mockResolvedValue(record);
  mocks.tx.cohortCertificate.update.mockImplementation(async ({ data }) => ({ id: 42, ...data }));
  mocks.prisma.$transaction.mockImplementation(async (callback) => callback(mocks.tx));
  mocks.fs.ensureDir.mockResolvedValue();
  mocks.fs.writeFile.mockResolvedValue();
  mocks.fs.remove.mockResolvedValue();
  mocks.render.mockResolvedValue(new Uint8Array([1, 2, 3]));
  mocks.send.mockResolvedValue();
});
describe('placement certificate service', () => {
  it('previews without issuing or sending', async () => {
    await previewPlacementCertificate(4, { assignments: 9, final_score: 90 }, 'A');
    expect(mocks.render).toHaveBeenCalledWith(expect.objectContaining({ certCode: expect.stringMatching(/^DRAFT\/RISE\/(I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII)\/\d{4}$/), grade: 'A' }));
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.fs.writeFile).not.toHaveBeenCalled();
  });
  it('uses the existing certificate number in a regeneration preview', async () => {
    mocks.prisma.cohortPlacement.findUnique.mockResolvedValue({ ...placement, certificate: { certificate_code: '042/RISE/XII/2026' } });
    await previewPlacementCertificate(4, {});
    expect(mocks.render).toHaveBeenCalledWith(expect.objectContaining({ certCode: '042/RISE/XII/2026' }));
  });
  it('downloads only a stored certificate inside the certificate directory', async () => {
    mocks.prisma.cohortPlacement.findUnique.mockResolvedValue({ ...placement, certificate: { file_path: 'certificates/2/final.pdf' } });
    mocks.fs.readFile.mockResolvedValue(Buffer.from('%PDF'));
    expect(await downloadPlacementCertificate(4)).toEqual(Buffer.from('%PDF'));
    expect(mocks.fs.readFile).toHaveBeenCalledWith(expect.stringMatching(/uploads\/certificates\/2\/final\.pdf$/));
    mocks.prisma.cohortPlacement.findUnique.mockResolvedValue({ ...placement, certificate: { file_path: '../outside.pdf' } });
    await expect(downloadPlacementCertificate(4)).rejects.toMatchObject({ statusCode: 404 });
  });
  it('preserves certificate identity on regeneration', async () => {
    const existing = { ...record, certificate_code: '042/RISE/XII/2026', grades_transcript: { grade: 'B' } };
    mocks.tx.cohortPlacement.findUnique.mockResolvedValue({ ...placement, certificate: existing });
    const result = await issuePlacementCertificate(4, { assignments: 85, final_score: 85 }, 'B');
    expect(mocks.tx.cohortCertificate.create).not.toHaveBeenCalled();
    expect(result.certificate_code).toBe(existing.certificate_code);
    expect(result.grades_transcript).toMatchObject({ final_score: 85, grade: 'B' });
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it.each([null, { assignments: 8, final_score: 8 }])('refuses to update a legacy certificate', async (grades_transcript) => {
    mocks.tx.cohortPlacement.findUnique.mockResolvedValue({ ...placement, certificate: { ...record, certificate_code: '042/RISE/XII/2026', grades_transcript } });
    await expect(issuePlacementCertificate(4, { assignments: 9 })).rejects.toMatchObject({ statusCode: 409 });
    expect(mocks.tx.cohortCertificate.update).not.toHaveBeenCalled();
    expect(mocks.fs.writeFile).not.toHaveBeenCalled();
  });
  it('creates the first certificate without sending email', async () => {
    const result = await issuePlacementCertificate(4, { assignments: 70, final_score: 90 }, 'A');
    expect(mocks.tx.cohortCertificate.create).toHaveBeenCalledOnce();
    expect(result.certificate_code).toBe('042/RISE/XII/2026');
    expect(result.grades_transcript).toMatchObject({ assignments: 70, final_score: 90, grade: 'A' });
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it('stores rounded component scores and the resulting final score', async () => {
    const result = await issuePlacementCertificate(4, { assignments: 85.56, case_study: 82.24, final_score: 92.24 }, 'A');
    expect(result.grades_transcript).toMatchObject({ assignments: 85.6, case_study: 82.2, final_test: null, final_score: 92.2, grade: 'A' });
    expect(result.grades_transcript).not.toHaveProperty('score_100');
  });
  it('does not email after write failure and cleans unreferenced files', async () => {
    mocks.fs.writeFile.mockRejectedValue(new Error('disk full'));
    mocks.prisma.cohortCertificate.findFirst.mockResolvedValue(null);
    await expect(issuePlacementCertificate(4, {})).rejects.toThrow('disk full');
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.fs.remove).toHaveBeenCalledOnce();
  });
  it('retains the file when commit status cannot be verified', async () => {
    mocks.prisma.$transaction.mockImplementation(async (callback) => { await callback(mocks.tx); throw new Error('commit disconnected'); });
    mocks.prisma.cohortCertificate.findFirst.mockRejectedValue(new Error('database unavailable'));
    await expect(issuePlacementCertificate(4, {})).rejects.toThrow('commit disconnected');
    expect(mocks.fs.remove).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it('returns 404 for a missing placement', async () => {
    mocks.prisma.cohortPlacement.findUnique.mockResolvedValue(null);
    await expect(previewPlacementCertificate(42, {})).rejects.toMatchObject({ statusCode: 404 });
  });
  it('rejects an overlapping issuance before making changes', async () => {
    mocks.tx.$queryRaw.mockResolvedValueOnce([{ locked: false }]);
    await expect(issuePlacementCertificate(4, {})).rejects.toMatchObject({ statusCode: 409 });
    expect(mocks.tx.cohortCertificate.create).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
