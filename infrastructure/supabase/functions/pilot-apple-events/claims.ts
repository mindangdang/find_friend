export function appleEvent(claims: Record<string, unknown>) {
  const { jti, iat, events } = claims;
  if (typeof jti !== 'string' || !/^[a-z0-9_.-]{1,180}$/i.test(jti) ||
    typeof iat !== 'number' || !Number.isInteger(iat) || !events || typeof events !== 'object' || Array.isArray(events)) {
    throw new Error('Invalid notification');
  }
  const { type, sub, event_time } = events as Record<string, unknown>;
  if (typeof sub !== 'string' || !/^[a-z0-9_.-]{1,180}$/i.test(sub) ||
    typeof type !== 'string' || !['email-enabled','email-disabled','consent-revoked','account-deleted'].includes(type) ||
    typeof event_time !== 'number' || !Number.isSafeInteger(event_time)) throw new Error('Invalid event');
  const occurred = new Date(event_time >= 1e12 ? event_time : event_time * 1000);
  if (!Number.isFinite(occurred.getTime()) || occurred.getTime() > (iat + 60) * 1000) throw new Error('Invalid event time');
  return { event_id: jti, subject: sub, kind: type, occurred_at: occurred.toISOString() };
}
