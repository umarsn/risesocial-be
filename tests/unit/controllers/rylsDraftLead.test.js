import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ saveDraft: vi.fn(), getDraft: vi.fn(), recordRylsLead: vi.fn() }));
vi.mock('../../../src/services/rylsDraftService.js', () => ({ rylsDraftService: { saveDraft: mocks.saveDraft, getDraft: mocks.getDraft } }));
vi.mock('../../../src/services/rylsLeadTracking.js', () => ({ recordRylsLead: mocks.recordRylsLead }));
vi.mock('../../../src/config/posthog.js', () => ({ captureEvent: vi.fn() }));
vi.mock('../../../src/integrations/metaCapi.js', () => ({ sendEvent: vi.fn(), getKnownPixelIds: vi.fn(), getMissingPixelIdRoles: vi.fn() }));

const { UserRylsDraftController } = await import('../../../src/controllers/user/rylsDraftController.js');
const { TrackingController } = await import('../../../src/controllers/shared/trackingController.js');
const token = 'a'.repeat(64);
const step1 = { fullName: 'Test', email: 'test@example.com', residence: 'Jakarta', nationality: 'ID', whatsapp: '123', institution: 'Test', dateOfBirth: '2000-01-01', gender: 'MALE', discoverSource: 'FRIENDS', scholarshipType: 'FULLY_FUNDED' };
const reply = () => ({ status: vi.fn().mockReturnThis(), send: vi.fn() });

describe('RYLS Lead on step 2', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.saveDraft.mockResolvedValue({ resumeToken: token });
    mocks.getDraft.mockResolvedValue({ currentStep: 2, formData: { step1 } });
    mocks.recordRylsLead.mockResolvedValue({ eventId: 'lead-id', pixelIds: ['pixel'] });
  });

  it('does not send Lead when the draft is saved', async () => {
    await new UserRylsDraftController().saveDraft({ body: { step: 2, formData: { step1 } } }, reply());
    expect(mocks.recordRylsLead).not.toHaveBeenCalled();
  });

  it('sends Lead when step 2 requests tracking for a completed draft', async () => {
    const response = reply();
    await new TrackingController().trackRylsLead({ body: { resumeToken: token } }, response);
    expect(mocks.recordRylsLead).toHaveBeenCalledWith(expect.objectContaining({ registrationId: token, step1 }), expect.anything());
    expect(response.send).toHaveBeenCalledWith(expect.objectContaining({ data: { eventId: 'lead-id', pixelIds: ['pixel'] } }));
  });

  it('rejects missing and incomplete drafts', async () => {
    const controller = new TrackingController();
    const invalid = reply();
    await controller.trackRylsLead({ body: { resumeToken: 'invalid' } }, invalid);
    expect(invalid.status).toHaveBeenCalledWith(400);
    mocks.getDraft.mockResolvedValueOnce({ currentStep: 1, formData: { step1 } });
    const incomplete = reply();
    await controller.trackRylsLead({ body: { resumeToken: token } }, incomplete);
    expect(incomplete.status).toHaveBeenCalledWith(400);
    expect(mocks.recordRylsLead).not.toHaveBeenCalled();
  });
});
