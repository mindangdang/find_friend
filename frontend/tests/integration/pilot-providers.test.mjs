import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchIdentityVerification, identityId } from '../../../infrastructure/supabase/functions/pilot-verification/identity.ts';
import { appleEvent } from '../../../infrastructure/supabase/functions/pilot-apple-events/claims.ts';

const attempt = '60000000-0000-4000-8000-000000000001';
const verifiedAt = '2026-12-10T03:00:00.000Z';
const testConfig = { storeId: 'store-fixture', channelKey: 'channel-fixture', secret: 'fixture-only', live: false };
const record = {
  id: identityId(attempt), version: 'V2', status: 'VERIFIED', verifiedAt,
  channel: { key: testConfig.channelKey, type: 'TEST' },
  verifiedCustomer: { phoneNumber: '01000001234', birthDate: '2000-08-15', ci: 'unused', name: 'unused' },
};
const responds = (data) => async () => Response.json(data);

test('PortOne identity result is bound to the server-selected attempt, store and channel', async () => {
  assert.deepEqual(await fetchIdentityVerification(testConfig, attempt, async (url, options) => {
    assert.equal(url.origin, 'https://api.portone.io');
    assert.equal(url.pathname, '/identity-verifications/' + identityId(attempt));
    assert.equal(url.searchParams.get('storeId'), testConfig.storeId);
    assert.equal(options.redirect, 'error');
    return Response.json(record);
  }), { status: 'verified', confirmedAt: verifiedAt, birthday: '2000-08-15', phone: '01000001234' });

  await assert.rejects(fetchIdentityVerification({ ...testConfig, live: true }, attempt, responds(record)), /channel mismatch/);
  await assert.rejects(fetchIdentityVerification(testConfig, attempt, responds({ ...record, id: 'another-attempt' })), /scope mismatch/);
  await assert.rejects(fetchIdentityVerification(testConfig, attempt, responds({ ...record, verifiedCustomer: {} })), /proof unavailable/);
  await assert.rejects(fetchIdentityVerification(testConfig, attempt, responds({ ...record, channel: undefined })), /channel mismatch/);
  const customer = { ...record.verifiedCustomer, phoneNumber: '821000001234' };
  assert.deepEqual(await fetchIdentityVerification(testConfig, attempt, responds({ ...record, verifiedCustomer: customer })),
    { status: 'verified', confirmedAt: verifiedAt, birthday: '2000-08-15', phone: '+821000001234' });
  await assert.rejects(fetchIdentityVerification(testConfig, attempt, responds({
    ...record, verifiedCustomer: { ...customer, birthDate: '2000-02-30' },
  })), /proof unavailable/);
  assert.deepEqual(await fetchIdentityVerification(testConfig, attempt, responds({ ...record, status: 'READY', channel: undefined })), { status: 'pending' });
  assert.deepEqual(await fetchIdentityVerification(testConfig, attempt, responds({ ...record, status: 'FAILED', channel: undefined })), { status: 'failed' });
  assert.deepEqual(await fetchIdentityVerification(testConfig, attempt, async () => new Response(null, { status: 404 })), { status: 'pending' });
  await assert.rejects(fetchIdentityVerification(testConfig, attempt, async () => new Response(null, { status: 503 })), /lookup unavailable/);
});

test('Apple claims retain only an event ID, subject, event type and time', () => {
  const iat = Date.parse(verifiedAt) / 1000;
  const event = { jti: 'event-01', iat,
    events: { type: 'email-disabled', sub: 'apple-user-1', event_time: iat, email: 'never-stored@example.test' } };
  assert.deepEqual(appleEvent(event), {
    event_id: 'event-01', subject: 'apple-user-1', kind: 'email-disabled', occurred_at: verifiedAt,
  });
  assert.deepEqual(appleEvent({ ...event, events: { ...event.events, event_time: iat * 1000 } }), appleEvent(event));
  assert.throws(() => appleEvent({ ...event, events: { ...event.events, type: 'unknown' } }), /Invalid event/);
  assert.throws(() => appleEvent({ ...event, events: { ...event.events, event_time: iat + 120 } }), /Invalid event time/);
});
