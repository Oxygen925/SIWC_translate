const MAX_MESSAGE_BYTES = 1024 * 1024;

export function encodeMessage(message) {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  if (body.length > MAX_MESSAGE_BYTES) throw new Error('Native message too large');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length);
  return Buffer.concat([header, body]);
}

export async function* decodeRequests(input) {
  let pending = Buffer.alloc(0);
  for await (const chunk of input) {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 4) {
      const bytes = pending.readUInt32LE();
      if (!bytes || bytes > MAX_MESSAGE_BYTES) throw new Error('Invalid native message length');
      if (pending.length < bytes + 4) break;
      yield JSON.parse(pending.toString('utf8', 4, bytes + 4));
      pending = pending.subarray(bytes + 4);
    }
  }
  if (pending.length) throw new Error('Incomplete native message');
}
