import { beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';

vi.mock('../../../../src/integrations/metaCapi.js', () => ({
  sendEvent: vi.fn().mockResolvedValue([{ pixelId: 'pixel-123', accepted: true }]),
  getKnownPixelIds: vi.fn().mockReturnValue(['pixel-123']),
  getMissingPixelIdRoles: vi.fn().mockReturnValue([]),
}));
vi.mock('../../../../src/config/posthog.js', () => ({ captureEvent: vi.fn() }));

describe('trackingRoutes', () => {
  let app;
  let sendEvent;

  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();

    app = Fastify({ logger: false });
    const metaCapi = await import('../../../../src/integrations/metaCapi.js');
    sendEvent = metaCapi.sendEvent;
    const { default: trackingRoutes } = await import('../../../../src/routes/shared/trackingRoutes.js');
    await app.register(trackingRoutes, { prefix: '/tracking' });
    await app.ready();
  });

  it('accepts a public tracking event and queues CAPI delivery', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/tracking/event',
      headers: {
        'user-agent': 'Vitest',
      },
      payload: {
        event_name: 'ViewContent',
        event_id: 'lead-123',
        event_source_url: 'https://risesocial.org/success',
        pixel_id: 'pixel-123',
        custom_data: { value: 15, currency: 'USD' },
        user_data: { email: 'umar@example.com' },
        fbp: 'fb.1.123',
        fbc: 'fb.1.456',
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(expect.objectContaining({
      success: true,
      data: { queued: true },
    }));
    expect(sendEvent).toHaveBeenCalledWith(expect.objectContaining({
      eventName: 'ViewContent',
      eventId: 'lead-123',
      eventSourceUrl: 'https://risesocial.org/success',
      pixelId: 'pixel-123',
      customData: { value: 15, currency: 'USD' },
      userData: { email: 'umar@example.com' },
      fbp: 'fb.1.123',
      fbc: 'fb.1.456',
      userAgent: 'Vitest',
    }));
  });

  it('rejects unsupported event names', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/tracking/event',
      payload: {
        event_name: 'UnsupportedEvent',
        event_id: 'event-123',
      },
    });

    expect(response.statusCode).toBe(400);
    expect(sendEvent).not.toHaveBeenCalled();
  });

  it('records the Meta response for each destination pixel', async () => {
    const { captureEvent } = await import('../../../../src/config/posthog.js');
    await app.inject({ method: 'POST', url: '/tracking/event', payload: {
      event_name: 'ViewContent', event_id: 'event-123', pixel_id: 'pixel-123',
    } });
    await vi.waitFor(() => expect(captureEvent).toHaveBeenCalledWith(
      expect.anything(), 'meta.pixel_tracking', expect.objectContaining({
        source: 'backend', event_name: 'ViewContent', event_id: 'event-123',
        pixel_id: 'pixel-123', status: 'accepted',
      }), expect.anything(),
    ));
  });

  it('does not create a PostHog person when browser identity is absent', async () => {
    const { captureEvent } = await import('../../../../src/config/posthog.js');
    await app.inject({ method: 'POST', url: '/tracking/event', payload: {
      event_name: 'ViewContent', event_id: 'event-no-person', pixel_id: 'pixel-123',
    } });
    await vi.waitFor(() => expect(captureEvent).toHaveBeenCalledWith(
      expect.anything(), 'meta.pixel_tracking', expect.objectContaining({ $process_person_profile: false }), expect.anything(),
    ));
  });

  it('records failed status when dispatch unexpectedly rejects', async () => {
    const { captureEvent } = await import('../../../../src/config/posthog.js');
    sendEvent.mockRejectedValueOnce(new Error('dispatch error'));
    const response = await app.inject({ method: 'POST', url: '/tracking/event', payload: {
      event_name: 'ViewContent', event_id: 'error-event', pixel_id: 'pixel-123',
    } });
    expect(response.statusCode).toBe(200);
    await vi.waitFor(() => expect(captureEvent).toHaveBeenCalledWith(
      expect.anything(), 'meta.pixel_tracking', expect.objectContaining({
        event_id: 'error-event', pixel_id: 'pixel-123', status: 'failed', reason: 'dispatch_error',
      }), expect.anything(),
    ));
  });

  it('reports unconfigured pixel ID roles for untargeted events', async () => {
    const { captureEvent } = await import('../../../../src/config/posthog.js');
    const { getMissingPixelIdRoles } = await import('../../../../src/integrations/metaCapi.js');
    getMissingPixelIdRoles.mockReturnValueOnce(['secondary']);
    await app.inject({ method: 'POST', url: '/tracking/event', payload: {
      event_name: 'ViewContent', event_id: 'event-missing-id',
    } });
    await vi.waitFor(() => expect(captureEvent).toHaveBeenCalledWith(
      expect.anything(), 'meta.pixel_tracking', expect.objectContaining({
        pixel_id: null, pixel_role: 'secondary', status: 'skipped', reason: 'missing_pixel_id',
      }), expect.anything(),
    ));
  });
});
