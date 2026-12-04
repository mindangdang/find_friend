const maxClockSkewSeconds = 300;
const maxPayloadBytes = 8192;

export async function verifiedBody(request: Request, secret: string, now = Date.now()) {
  const timestamp = request.headers.get('x-dongne-timestamp') ?? '';
  const signature = request.headers.get('x-dongne-signature') ?? '';
  if (!/^\d{10,12}$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > maxClockSkewSeconds
    || !/^sha256=[a-f0-9]{64}$/.test(signature) || !request.body) return null;

  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = request.body.getReader();
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      length += part.value.length;
      if (length > maxPayloadBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  const encoder = new TextEncoder();
  const prefix = encoder.encode(timestamp + '.');
  const signed = new Uint8Array(prefix.length + length);
  signed.set(prefix);
  let offset = prefix.length;
  for (const chunk of chunks) {
    signed.set(chunk, offset);
    offset += chunk.length;
  }
  const digest = Uint8Array.from(signature.slice(7).match(/../g) ?? [], (hex) => Number.parseInt(hex, 16));
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return await crypto.subtle.verify('HMAC', key, digest, signed) ? new TextDecoder().decode(signed.subarray(prefix.length)) : null;
}
