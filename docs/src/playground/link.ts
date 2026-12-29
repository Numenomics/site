/**
 * Playground links keep the whole model in the URL fragment, so it never reaches a server.
 * eval.numenomics.com writes the same two forms (`playgroundUrl` in Numenomics/apin):
 *
 *   #v1=      base64url(deflate-raw(UTF-8 JSON))
 *   #v1-raw=  base64url(UTF-8 JSON), for browsers without `CompressionStream`
 *
 * base64url has no padding. The JSON is `{ name, source, data?, note? }`.
 */

export type SharedModel = {
  name?: string;
  source: string;
  /** Left out when the data is too large for a link. `note` then says where to find it. */
  data?: Record<string, unknown>;
  note?: string;
};

/** Stops a small link from unpacking into more than the page can hold. */
const MAX_BYTES = 16 * 1024 * 1024;

/** The model in a URL fragment, or null if the fragment is not a playground link. */
export async function readLink(hash: string): Promise<SharedModel | null> {
  const match = /^#(v1|v1-raw)=(.*)$/s.exec(hash);
  if (!match) return null;
  const packed = fromBase64Url(match[2]);
  const json = match[1] === 'v1' ? await inflate(packed) : packed;
  if (json.length > MAX_BYTES) throw new Error('its model is too large to open.');
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json));
  } catch {
    throw new Error('its contents are not valid JSON.');
  }
  return validate(value);
}

/** The URL that opens `model` on `page`. */
export async function writeLink(
  page: string,
  { name, source, data, note }: SharedModel,
  Compressor: typeof CompressionStream | undefined = globalThis.CompressionStream,
): Promise<string> {
  // The key order matches eval.numenomics.com. `stringify` drops the undefined ones.
  const json = new TextEncoder().encode(JSON.stringify({ name, source, data, note }));
  let packed: Uint8Array;
  try {
    if (!Compressor) throw new Error('no CompressionStream');
    const stream = new Blob([json]).stream().pipeThrough(new Compressor('deflate-raw'));
    packed = new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return `${page}#v1-raw=${toBase64Url(json)}`;
  }
  return `${page}#v1=${toBase64Url(packed)}`;
}

function validate(value: unknown): SharedModel {
  if (!isRecord(value) || typeof value.source !== 'string' || !value.source.trim()) {
    throw new Error('it has no model source.');
  }
  const { name, source, data, note } = value;
  if (data !== undefined && data !== null && !isRecord(data)) {
    throw new Error('its data is not a JSON object.');
  }
  return {
    source,
    ...(isRecord(data) && { data }),
    ...(typeof name === 'string' && name.trim() && { name: name.trim().slice(0, 200) }),
    ...(typeof note === 'string' && note.trim() && { note: note.trim().slice(0, 2000) }),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

async function inflate(packed: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  let stream: DecompressionStream;
  try {
    stream = new DecompressionStream('deflate-raw');
  } catch {
    throw new Error('this browser cannot unpack compressed links. Update the browser and try again.');
  }
  const reader = new Blob([packed]).stream().pipeThrough(stream).getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw new Error('part of it is missing or changed.');
    });
    if (done) break;
    size += value.length;
    if (size > MAX_BYTES) {
      void reader.cancel();
      throw new Error('its model is too large to open.');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

function toBase64Url(bytes: Uint8Array): string {
  let text = '';
  // `fromCharCode` takes one argument per byte, so spread the bytes in pieces.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  if (!/^[\w-]+$/.test(text)) throw new Error('part of it is missing or changed.');
  try {
    return Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) =>
      c.charCodeAt(0),
    );
  } catch {
    throw new Error('part of it is missing or changed.');
  }
}
