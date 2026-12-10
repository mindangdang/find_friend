type IdentityConfig = { storeId: string; channelKey: string; secret: string; live: boolean };
export const identityId = (attempt: string) => 'pass-' + attempt;
export const validAttempt = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);

export async function fetchIdentityVerification(config: IdentityConfig, attempt: string, fetcher = fetch) {
  if (!validAttempt(attempt)) throw new Error('Invalid identity attempt');
  const id = identityId(attempt);
  const url = new URL('https://api.portone.io/identity-verifications/' + id);
  url.searchParams.set('storeId', config.storeId);
  const reply = await fetcher(url, {
    headers: { Authorization: 'PortOne ' + config.secret, Accept: 'application/json' },
    redirect: 'error', signal: AbortSignal.timeout(60_000),
  });
  if (reply.status === 404) return { status: 'pending' } as const;
  if (!reply.ok) throw new Error('Identity lookup unavailable');
  const data = await reply.json();
  if (!data || data.id !== id || data.version !== 'V2') throw new Error('Identity scope mismatch');
  const channelMatches = data.channel?.key === config.channelKey && data.channel?.type === (config.live ? 'LIVE' : 'TEST');
  if (data.channel == null || channelMatches) {
    if (data.status === 'READY') return { status: 'pending' } as const;
    if (data.status === 'FAILED') return { status: 'failed' } as const;
  }
  if (!channelMatches) {
    throw new Error('Identity channel mismatch');
  }
  const { phoneNumber, birthDate } = data.verifiedCustomer ?? {};
  const birthday = typeof birthDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(birthDate)
    ? new Date(birthDate + 'T00:00:00Z') : null;
  if (data.status !== 'VERIFIED' || typeof phoneNumber !== 'string' || !/^(?:010\d{8}|\+?8210\d{8})$/.test(phoneNumber)
    || !birthday || !Number.isFinite(birthday.valueOf()) || birthday.toISOString().slice(0, 10) !== birthDate ||
    typeof data.verifiedAt !== 'string' || !Number.isFinite(Date.parse(data.verifiedAt))) {
    throw new Error('Identity proof unavailable');
  }
  const phone = phoneNumber.startsWith('82') ? '+' + phoneNumber : phoneNumber;
  return { status: 'verified', phone, birthday: birthDate, confirmedAt: data.verifiedAt } as const;
}
