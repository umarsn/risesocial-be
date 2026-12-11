import Fastify from 'fastify';
import { submitRegistrationSchema } from '../../../src/schemas/admin/rylsRegistrationSchemas.js';
import { UserRylsRegistrationController } from '../../../src/controllers/user/rylsRegistrationController.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recordRylsLead } from '../../../src/services/rylsLeadTracking.js';

const mocks = vi.hoisted(() => ({
  sendEvent: vi.fn(), captureEvent: vi.fn(),
  getConfiguredPixelIds: vi.fn(), getKnownPixelIds: vi.fn(), getMissingPixelIdRoles: vi.fn(),
}));

vi.mock('../../../src/integrations/metaCapi.js', () => ({
  sendEvent: mocks.sendEvent, getConfiguredPixelIds: mocks.getConfiguredPixelIds, getKnownPixelIds: mocks.getKnownPixelIds, getMissingPixelIdRoles: mocks.getMissingPixelIdRoles,
}));
vi.mock('../../../src/config/posthog.js', () => ({ captureEvent: mocks.captureEvent }));

vi.mock('../../../src/services/user/rylsRegistrationService.js', () => ({ rylsRegistrationService: {} }));

const form = { registrationId: 1, paymentId: 2, step1: { email: 'Applicant@example.com', fullName: 'Applicant Name', whatsapp: '08123456789' } };
const request = { headers: { 'user-agent': 'Browser' }, log: { warn: vi.fn() } };

describe('recordRylsLead', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.sendEvent.mockResolvedValue([{ pixelId: 'primary', accepted: true }]);
    mocks.getConfiguredPixelIds.mockReturnValue(['primary']);
    mocks.getKnownPixelIds.mockReturnValue(['primary']);
    mocks.getMissingPixelIdRoles.mockReturnValue([]);
  });

  it('shares an opaque event ID across delivery and the browser receipt', async () => {
    const event = await recordRylsLead(form, request);
    expect(event).toEqual({ eventId: expect.any(String), pixelIds: ['primary'] });
    expect(mocks.sendEvent).toHaveBeenCalledWith(expect.objectContaining({ eventName: 'Lead', eventId: event.eventId }));
    expect(mocks.captureEvent).toHaveBeenCalledWith(null, 'ryls.lead_created', expect.objectContaining({ lead_id: event.eventId }), request);
  });

  it('records each pixel CAPI result without delaying registration', async () => {
    mocks.getConfiguredPixelIds.mockReturnValue(['primary', 'secondary']);
    mocks.sendEvent.mockResolvedValue([
      { pixelId: 'primary', accepted: true },
      { pixelId: 'secondary', accepted: false },
    ]);
    const lead = await recordRylsLead(form, request);
    await vi.waitFor(() => expect(mocks.captureEvent).toHaveBeenCalledWith(
      expect.anything(), 'ryls.meta_lead_tracking',
      expect.objectContaining({ source: 'backend', pixel_id: 'secondary', status: 'failed', event_id: lead.eventId }), request,
    ));
    expect(mocks.captureEvent).toHaveBeenCalledWith(
      expect.anything(), 'ryls.meta_lead_tracking',
      expect.objectContaining({ source: 'backend', pixel_id: 'primary', status: 'accepted', event_id: lead.eventId }), request,
    );
    expect(mocks.captureEvent).toHaveBeenCalledWith(
      expect.anything(), 'meta.pixel_tracking',
      expect.objectContaining({ source: 'backend', event_name: 'Lead', pixel_id: 'primary', status: 'accepted', event_id: lead.eventId }), request,
    );
  });

  it('records failed delivery for each pixel if CAPI dispatch rejects', async () => {
    mocks.getConfiguredPixelIds.mockReturnValue(['primary', 'secondary']);
    mocks.sendEvent.mockRejectedValue(new Error('network failure'));
    const lead = await recordRylsLead(form, request);
    await vi.waitFor(() => expect(mocks.captureEvent).toHaveBeenCalledWith(
      `ryls-lead:${lead.eventId}`, 'ryls.meta_lead_tracking',
      expect.objectContaining({ pixel_id: 'secondary', status: 'failed' }), request,
    ));
    expect(mocks.captureEvent).toHaveBeenCalledWith(
      `ryls-lead:${lead.eventId}`, 'ryls.meta_lead_tracking',
      expect.objectContaining({ pixel_id: 'primary', status: 'failed' }), request,
    );
  });

  it('still allows browser tracking if CAPI credentials are absent', async () => {
    mocks.getConfiguredPixelIds.mockReturnValue([]);
    expect(await recordRylsLead(form, request)).toEqual({ eventId: expect.any(String), pixelIds: [] });
    expect(mocks.sendEvent).not.toHaveBeenCalled();
    expect(mocks.captureEvent).toHaveBeenCalledWith(
      expect.anything(), 'meta.pixel_tracking', expect.objectContaining({
        pixel_id: 'primary', status: 'skipped', $process_person_profile: false,
      }), request,
    );
  });

  it('reports a missing pixel ID by role without blocking registration', async () => {
    mocks.getMissingPixelIdRoles.mockReturnValue(['primary']);
    const lead = await recordRylsLead(form, request);
    expect(mocks.captureEvent).toHaveBeenCalledWith(
      expect.anything(), 'meta.pixel_tracking', expect.objectContaining({
        event_id: lead.eventId, pixel_id: null, pixel_role: 'primary', status: 'skipped', reason: 'missing_pixel_id',
      }), request,
    );
  });

  it('records a saved submission without consulting payment status', async () => {
    expect(await recordRylsLead({ ...form, paymentId: undefined }, request))
      .toEqual({ eventId: expect.any(String), pixelIds: ['primary'] });
    expect(mocks.sendEvent).toHaveBeenCalledOnce();
  });

  it('does not track without a saved registration', async () => {
    expect(await recordRylsLead({ ...form, registrationId: undefined }, request)).toBeUndefined();
    expect(mocks.sendEvent).not.toHaveBeenCalled();
  });

  it('reuses a stable ID for the same registration and differs for another registration', async () => {
    const first = await recordRylsLead(form, request);
    const retried = await recordRylsLead(form, request);
    const second = await recordRylsLead({ ...form, registrationId: 2 }, request);
    expect(first.eventId).toEqual(retried.eventId);
    expect(second.eventId).not.toEqual(first.eventId);
  });
  it('returns the same lead ID through the final-submit response schema only after a successful save', async () => {
    const controller = new UserRylsRegistrationController();
    controller.registrationService = {
      submitRegistration: vi.fn()
        .mockRejectedValueOnce(new Error('Missing required fields'))
        .mockResolvedValueOnce({ registrationId: 1, submissionId: 1 }),
    };
    const app = Fastify();
    app.post('/submit', { schema: submitRegistrationSchema }, controller.submitRegistration);
    const payload = {
      step1: {
        ...form.step1, residence: 'Bandung', nationality: 'Indonesia', institution: 'Test',
        dateOfBirth: '2000-02-12', gender: 'FEMALE', discoverSource: 'FRIENDS',
        scholarshipType: 'FULLY_FUNDED',
      },
      tracking: { utm_source: 'meta' },
    };
    try {
      const failed = await app.inject({ method: 'POST', url: '/submit', payload });
      expect(failed.statusCode).toBe(400);
      expect(mocks.sendEvent).not.toHaveBeenCalled();

      const saved = await app.inject({ method: 'POST', url: '/submit', payload });
      expect(saved.statusCode).toBe(201);
      const { metaLead } = saved.json().data;
      expect(metaLead).toEqual({ eventId: expect.any(String), pixelIds: ['primary'] });
      expect(mocks.sendEvent).toHaveBeenCalledWith(expect.objectContaining({ eventId: metaLead.eventId }));
      expect(mocks.captureEvent).toHaveBeenCalledWith(null, 'ryls.lead_created', expect.objectContaining({ utm_source: 'meta' }), expect.anything());
    } finally {
      await app.close();
    }
  });

});
