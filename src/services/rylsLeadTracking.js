import { createHash } from 'node:crypto';
import { captureEvent } from '../config/posthog.js';
import { getConfiguredPixelIds, getKnownPixelIds, getMissingPixelIdRoles, sendEvent } from '../integrations/metaCapi.js';

const SOURCE_URL = 'https://risesocial.org/programs/rise-young-leaders-summit/registration/payment';

export async function recordRylsLead({ registrationId, step1, tracking }, request) {
  const email = step1?.email?.trim();
  if (!registrationId || !email) return;

  const edition = process.env.RYLS_TRACKING_EDITION || '2027';
  const eventId = createHash('sha256').update(`ryls-registration:${registrationId}`).digest('hex');

  const utm = Object.fromEntries(['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']
    .filter((key) => typeof tracking?.[key] === 'string' && tracking[key].trim())
    .map((key) => [key, tracking[key].trim()]));
  captureEvent(null, 'ryls.lead_created', {
    source: 'backend', lead_id: eventId, edition, scholarship_type: step1.scholarshipType ?? null, ...utm,
  }, request);

  const pixelIds = getConfiguredPixelIds();
  const recordDelivery = (pixelId, status, detail = {}) => {
    try {
      const hasIdentity = Boolean(request.headers?.['x-posthog-distinct-id']);
      const distinctId = hasIdentity ? null : `ryls-lead:${eventId}`;
      const anonymous = hasIdentity ? {} : { $process_person_profile: false };
      captureEvent(distinctId, 'ryls.meta_lead_tracking', {
        source: 'backend', pixel_id: pixelId, event_id: eventId, status, ...detail, ...anonymous,
      }, request);
      captureEvent(distinctId, 'meta.pixel_tracking', {
        source: 'backend', event_name: 'Lead', pixel_id: pixelId, event_id: eventId, status, ...detail, ...anonymous,
      }, request);
    } catch {
      request.log.warn({ eventId, pixelId }, 'RYLS Meta Lead diagnostic failed');
    }
  };

  for (const role of getMissingPixelIdRoles()) {
    recordDelivery(null, 'skipped', { pixel_role: role, reason: 'missing_pixel_id' });
  }
  for (const pixelId of getKnownPixelIds()) {
    if (!pixelIds.includes(pixelId)) recordDelivery(pixelId, 'skipped');
  }
  if (!pixelIds.length) {
    request.log.warn({ eventId }, 'RYLS Meta Lead CAPI skipped: no configured pixel credentials');
    return { eventId, pixelIds };
  }

  // Keep registration independent of Meta latency. The browser gets the accepted lead ID immediately.
  void sendEvent({
    eventName: 'Lead',
    eventId,
    eventSourceUrl: SOURCE_URL,
    userData: { email, phone: step1.whatsapp },
    customData: { content_name: 'RYLS Registration', content_category: 'RYLS' },
    fbp: tracking?.fbp,
    fbc: tracking?.fbc,
    clientIp: request.ip,
    userAgent: request.headers['user-agent'],
    retryTransient: true,
  }).then((results) => {
    for (const result of results) {
      if (result.skipped) continue;
      recordDelivery(result.pixelId, result.accepted ? 'accepted' : 'failed');
      if (!result.accepted) request.log.warn({ eventId, pixelId: result.pixelId }, 'RYLS Meta Lead delivery failed');
    }
  }).catch(() => {
    for (const pixelId of pixelIds) recordDelivery(pixelId, 'failed');
    request.log.warn({ eventId }, 'RYLS Meta Lead delivery failed');
  });

  return { eventId, pixelIds };
}
