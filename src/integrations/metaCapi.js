import { createHash } from 'crypto';
import { setTimeout as delay } from 'node:timers/promises';

function normalizeAndHash(value) {
  if (!value) return undefined;
  return createHash('sha256').update(String(value).toLowerCase().trim()).digest('hex');
}

function normalizePhone(phone) {
  if (!phone) return undefined;
  let digits = String(phone).replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  return digits || undefined;
}

/**
 * Resolve pixel + access token pair.
 *
 * - `META_PIXEL_ID`   + `META_ACCESS_TOKEN`   → primary pixel
 * - `META_PIXEL_ID_2` + `META_ACCESS_TOKEN_2` → secondary pixel
 *
 * If `pixelId` is provided by the frontend, route to the matching pair.
 * Otherwise fan-out to all configured pixels.
 */
function resolveCredentialPairs(pixelId) {
  const pairs = [];
  const primaryId = process.env.META_PIXEL_ID;
  const primaryToken = process.env.META_ACCESS_TOKEN;
  const secondaryId = process.env.META_PIXEL_ID_2;
  const secondaryToken = process.env.META_ACCESS_TOKEN_2;

  if (pixelId) {
    if (pixelId === primaryId && primaryToken) {
      pairs.push({ pixelId: primaryId, accessToken: primaryToken });
    } else if (pixelId === secondaryId && secondaryToken) {
      pairs.push({ pixelId: secondaryId, accessToken: secondaryToken });
    }
    return pairs;
  }

  if (primaryId && primaryToken) pairs.push({ pixelId: primaryId, accessToken: primaryToken });
  if (secondaryId && secondaryToken) pairs.push({ pixelId: secondaryId, accessToken: secondaryToken });
  return pairs;
}

function buildUserData({ email, phone, firstName, lastName } = {}, { fbp, fbc, clientIp, userAgent } = {}) {
  return {
    ...(email && { em: normalizeAndHash(email) }),
    ...(phone && { ph: normalizeAndHash(normalizePhone(phone)) }),
    ...(firstName && { fn: normalizeAndHash(firstName) }),
    ...(lastName && { ln: normalizeAndHash(lastName) }),
    ...(fbp && { fbp }),
    ...(fbc && { fbc }),
    ...(clientIp && { client_ip_address: clientIp }),
    ...(userAgent && { client_user_agent: userAgent }),
  };
}

export function getConfiguredPixelIds() {
  return [...new Set(resolveCredentialPairs().map(({ pixelId }) => pixelId))];
}

export function getKnownPixelIds() {
  return [...new Set([process.env.META_PIXEL_ID, process.env.META_PIXEL_ID_2].filter(Boolean))];
}

export function getMissingPixelIdRoles() {
  return [
    ...(!process.env.META_PIXEL_ID ? ['primary'] : []),
    ...(!process.env.META_PIXEL_ID_2 ? ['secondary'] : []),
  ];
}

async function postToCapi(events, { pixelId, accessToken, testEventCode, retryTransient }) {
  const payload = { data: events, ...(testEventCode && { test_event_code: testEventCode }) };
  const maxAttempts = retryTransient ? 3 : 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetch(`https://graph.facebook.com/v22.0/${pixelId}/events?access_token=${encodeURIComponent(accessToken)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000),
      });
      const body = await response.json().catch(() => null);
      if (response.ok && body?.events_received > 0) return { pixelId, accepted: true };

      console.warn('[metaCapi] event not accepted', {
        pixelId, statusCode: response.status, code: body?.error?.code, traceId: body?.fbtrace_id ?? body?.error?.fbtrace_id,
      });
      if (response.status !== 429 && response.status < 500) break;
    } catch {
      console.warn('[metaCapi] request failed', { pixelId, attempt });
    }
    if (attempt < maxAttempts) await delay(500 * attempt);
  }
  return { pixelId, accepted: false };
}

export async function sendEvent({
  eventName,
  eventId,
  eventSourceUrl,
  pixelId,
  userData = {},
  customData = {},
  fbp,
  fbc,
  clientIp,
  userAgent,
  retryTransient = false,
}) {
  const pairs = resolveCredentialPairs(pixelId);
  const targets = pixelId ? getKnownPixelIds().filter(id => id === pixelId) : getKnownPixelIds();
  const skipped = targets.filter(id => !pairs.some(pair => pair.pixelId === id))
    .map(id => ({ pixelId: id, accepted: false, skipped: true }));
  if (pairs.length === 0) {
    console.warn('[metaCapi] no pixel/token pair configured, skipping CAPI');
    return skipped;
  }

  const eventPayload = {
    event_name: eventName,
    event_time: Math.floor(Date.now() / 1000),
    ...(eventId && { event_id: eventId }),
    action_source: 'website',
    ...(eventSourceUrl && { event_source_url: eventSourceUrl }),
    user_data: buildUserData(userData, { fbp, fbc, clientIp, userAgent }),
    ...(Object.keys(customData).length > 0 && { custom_data: customData }),
  };

  const testEventCode = process.env.META_TEST_EVENT_CODE || undefined;
  const uniquePairs = [...new Map(pairs.map(pair => [pair.pixelId, pair])).values()];
  const results = await Promise.all(
    uniquePairs.map((pair) => postToCapi([eventPayload], { ...pair, testEventCode, retryTransient })),
  );
  return [...results, ...skipped];
}

