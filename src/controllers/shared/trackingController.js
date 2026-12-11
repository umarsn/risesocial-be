import { getKnownPixelIds, getMissingPixelIdRoles, sendEvent } from '../../integrations/metaCapi.js';
import { captureEvent } from '../../config/posthog.js';
import { errorResponse, successResponse } from '../../utils/response.js';

const ALLOWED_EVENTS = [
  'ViewContent',
  'InitiateCheckout',
  'Purchase',
  'CompleteRegistration',
  'CompleteRegistrationStep2',
  'CompleteRegistrationStep3',
  'RYLSRegisterClick',
  'RYLSGuidebookClick',
];

export class TrackingController {
  async trackEvent(request, reply) {
    const {
      event_name,
      event_id,
      event_source_url,
      pixel_id,
      custom_data,
      user_data,
      fbp,
      fbc,
    } = request.body ?? {};

    if (!event_name || !ALLOWED_EVENTS.includes(event_name)) {
      return reply.status(400).send(errorResponse('Invalid event_name', 400, `Allowed: ${ALLOWED_EVENTS.join(', ')}`));
    }

    const recordResult = (result) => {
      try {
        const hasIdentity = Boolean(request.headers?.['x-posthog-distinct-id']);
        const distinctId = hasIdentity ? null : `meta-event:${event_id || request.id}`;
        captureEvent(distinctId, 'meta.pixel_tracking', {
          source: 'backend', event_name, event_id: event_id ?? null,
          pixel_id: result.pixelId ?? null, status: result.skipped ? 'skipped' : result.accepted ? 'accepted' : 'failed',
          ...(result.reason ? { reason: result.reason } : {}),
          ...(result.pixelRole ? { pixel_role: result.pixelRole } : {}),
          ...(!hasIdentity ? { $process_person_profile: false } : {}),
        }, request);
      } catch {
        request.log?.warn('Meta CAPI diagnostic failed');
      }
    };

    if (!pixel_id) {
      for (const role of getMissingPixelIdRoles()) {
        recordResult({ pixelId: null, pixelRole: role, skipped: true, reason: 'missing_pixel_id' });
      }
    }

    sendEvent({
      eventName: event_name,
      eventId: event_id,
      eventSourceUrl: event_source_url,
      pixelId: pixel_id,
      userData: user_data ?? {},
      customData: custom_data ?? {},
      fbp,
      fbc,
      clientIp: request.ip,
      userAgent: request.headers['user-agent'],
    }).then((results) => {
      for (const result of results ?? []) {
        recordResult(result);
      }
    }).catch((error) => {
      for (const id of pixel_id ? [pixel_id] : getKnownPixelIds()) {
        recordResult({ pixelId: id, accepted: false, reason: 'dispatch_error' });
      }
      request.log?.warn({ err: error }, 'Meta CAPI event delivery failed');
    });

    return reply.send(successResponse({ queued: true }, 'Event tracked'));
  }
}

export const trackingController = new TrackingController();

