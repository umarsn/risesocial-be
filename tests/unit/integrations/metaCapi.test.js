import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'crypto';

const hash = (value) => createHash('sha256').update(String(value).toLowerCase().trim()).digest('hex');

describe('metaCapi integration', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue({ events_received: 1 }),
    }));

    delete process.env.META_PIXEL_ID;
    delete process.env.META_ACCESS_TOKEN;
    delete process.env.META_PIXEL_ID_2;
    delete process.env.META_ACCESS_TOKEN_2;
    delete process.env.META_TEST_EVENT_CODE;
  });

  it('sends a normalized Meta CAPI payload to the primary pixel', async () => {
    process.env.META_PIXEL_ID = 'global-pixel';
    process.env.META_ACCESS_TOKEN = 'global-token';
    process.env.META_TEST_EVENT_CODE = 'TEST123';

    const { sendEvent } = await import('../../../src/integrations/metaCapi.js');

    await sendEvent({
      eventName: 'Lead',
      eventId: 'lead-123',
      eventSourceUrl: 'https://risesocial.org/programs/rise-young-leaders-summit/registration/success',
      userData: {
        email: ' Umar@Example.COM ',
        phone: '0812-3456-7890',
        firstName: 'Umar',
        lastName: 'Sani',
      },
      customData: {
        content_name: 'Fully Funded',
        value: 15,
        currency: 'USD',
      },
      fbp: 'fb.1.123',
      fbc: 'fb.1.456',
      clientIp: '127.0.0.1',
      userAgent: 'Vitest',
    });

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe('https://graph.facebook.com/v22.0/global-pixel/events?access_token=global-token');
    expect(options.method).toBe('POST');

    const payload = JSON.parse(options.body);
    expect(payload.test_event_code).toBe('TEST123');
    expect(payload.data).toHaveLength(1);
    expect(payload.data[0]).toMatchObject({
      event_name: 'Lead',
      event_id: 'lead-123',
      action_source: 'website',
      event_source_url: 'https://risesocial.org/programs/rise-young-leaders-summit/registration/success',
      custom_data: {
        content_name: 'Fully Funded',
        value: 15,
        currency: 'USD',
      },
    });
    expect(payload.data[0].user_data).toMatchObject({
      em: hash('umar@example.com'),
      ph: hash('6281234567890'),
      fn: hash('umar'),
      ln: hash('sani'),
      fbp: 'fb.1.123',
      fbc: 'fb.1.456',
      client_ip_address: '127.0.0.1',
      client_user_agent: 'Vitest',
    });
  });

  it('routes to the secondary pixel when pixelId matches META_PIXEL_ID_2', async () => {
    process.env.META_PIXEL_ID = 'primary-pixel';
    process.env.META_ACCESS_TOKEN = 'primary-token';
    process.env.META_PIXEL_ID_2 = 'secondary-pixel';
    process.env.META_ACCESS_TOKEN_2 = 'secondary-token';

    const { sendEvent } = await import('../../../src/integrations/metaCapi.js');

    await sendEvent({
      eventName: 'Purchase',
      eventId: 'TRX-001',
      eventSourceUrl: 'https://risesocial.org/academy/esg/payment',
      pixelId: 'secondary-pixel',
      customData: { value: 150000, currency: 'IDR' },
      userData: { email: 'buyer@example.com' },
    });

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe('https://graph.facebook.com/v22.0/secondary-pixel/events?access_token=secondary-token');
  });

  it('fans out to both pixels when no pixelId is provided', async () => {
    process.env.META_PIXEL_ID = 'primary-pixel';
    process.env.META_ACCESS_TOKEN = 'primary-token';
    process.env.META_PIXEL_ID_2 = 'secondary-pixel';
    process.env.META_ACCESS_TOKEN_2 = 'secondary-token';

    const { sendEvent } = await import('../../../src/integrations/metaCapi.js');

    await sendEvent({
      eventName: 'Lead',
      eventId: 'lead-123',
      eventSourceUrl: 'https://risesocial.org/success',
    });

    expect(fetch).toHaveBeenCalledTimes(2);
    const urls = fetch.mock.calls.map(([url]) => url);
    expect(urls).toContain('https://graph.facebook.com/v22.0/primary-pixel/events?access_token=primary-token');
    expect(urls).toContain('https://graph.facebook.com/v22.0/secondary-pixel/events?access_token=secondary-token');
  });

  it('retries a transient rejection with the same event ID', async () => {
    process.env.META_PIXEL_ID = 'global-pixel';
    process.env.META_ACCESS_TOKEN = 'global-token';
    fetch.mockResolvedValueOnce({
      ok: false, status: 503, json: vi.fn().mockResolvedValue({ error: { code: 2 } }),
    });
    const { sendEvent } = await import('../../../src/integrations/metaCapi.js');

    await expect(sendEvent({
      eventName: 'Lead', eventId: 'lead-stable', retryTransient: true,
    })).resolves.toEqual([{ pixelId: 'global-pixel', accepted: true }]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.map(([, options]) => JSON.parse(options.body).data[0].event_id))
      .toEqual(['lead-stable', 'lead-stable']);
  });

  it('skips CAPI without configured credentials', async () => {
    const { sendEvent } = await import('../../../src/integrations/metaCapi.js');

    await sendEvent({
      eventName: 'Lead',
      eventId: 'lead-123',
      eventSourceUrl: 'https://risesocial.org/success',
    });

    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports a configured pixel whose token is missing without sending to Meta', async () => {
    process.env.META_PIXEL_ID = 'primary-pixel';
    const { sendEvent } = await import('../../../src/integrations/metaCapi.js');
    await expect(sendEvent({ eventName: 'Lead', eventId: 'test' })).resolves.toEqual([
      { pixelId: 'primary-pixel', accepted: false, skipped: true },
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports the missing primary token while sending to the configured secondary', async () => {
    process.env.META_PIXEL_ID = 'primary-pixel';
    process.env.META_PIXEL_ID_2 = 'secondary-pixel';
    process.env.META_ACCESS_TOKEN_2 = 'secondary-token';
    const { sendEvent } = await import('../../../src/integrations/metaCapi.js');
    await expect(sendEvent({ eventName: 'Lead', eventId: 'test' })).resolves.toEqual([
      { pixelId: 'secondary-pixel', accepted: true },
      { pixelId: 'primary-pixel', accepted: false, skipped: true },
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
