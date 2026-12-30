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

/** The most base64url text a link may hold. Chromium does not open a URL of more than 2 MiB. */
export const MAX_PAYLOAD_CHARS = 2 * 1024 * 1024 - 1024;

/** The most JSON a link may unpack to. Stops a small link from filling the memory of the page. */
export const MAX_JSON_BYTES = 16 * 1024 * 1024;

/** Deflate expands at most about 1032 times, so one slice unpacks to about 4 MiB at most. */
const INFLATE_SLICE_BYTES = 4 * 1024;

/**
 * The model in a URL fragment, or null if the fragment is not a playground link. Throws if the
 * link is damaged or over a limit. The length is checked before anything is decoded.
 */
export async function readLink(hash: string): Promise<SharedModel | null> {
  const match = /^#(v1|v1-raw)=(.*)$/s.exec(hash);
  if (!match) return null;
  if (match[2].length > MAX_PAYLOAD_CHARS) throw new Error(TOO_LARGE);
  const packed = fromBase64Url(match[2]);
  const json = match[1] === 'v1' ? await inflate(packed) : packed;
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json));
  } catch {
    throw new Error('its contents are not valid JSON.');
  }
  return validate(value);
}

/** The URL that opens `model` on `page`. Throws if `readLink` would refuse it as too large. */
export async function writeLink(
  page: string,
  { name, source, data, note }: SharedModel,
  Compressor: typeof CompressionStream | undefined = globalThis.CompressionStream,
): Promise<string> {
  // The key order matches eval.numenomics.com. `stringify` drops the undefined ones.
  const json = new TextEncoder().encode(JSON.stringify({ name, source, data, note }));
  if (json.length > MAX_JSON_BYTES) throw new Error(TOO_LARGE);
  let form = 'v1';
  let packed: Uint8Array;
  try {
    if (!Compressor) throw new Error('no CompressionStream');
    const stream = new Blob([json]).stream().pipeThrough(new Compressor('deflate-raw'));
    packed = new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    form = 'v1-raw';
    packed = json;
  }
  if (Math.ceil((packed.length * 4) / 3) > MAX_PAYLOAD_CHARS) throw new Error(TOO_LARGE);
  return `${page}#${form}=${toBase64Url(packed)}`;
}

const TOO_LARGE = 'its model and data are too large for a link.';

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
  // A browser may unpack a whole input chunk before the first read, however large the output.
  // Small slices, each sent only when the last one is used up, let the size check stop it.
  let sent = 0;
  const slices = new ReadableStream<Uint8Array<ArrayBuffer>>(
    {
      pull(controller) {
        if (sent >= packed.length) return controller.close();
        controller.enqueue(packed.slice(sent, sent + INFLATE_SLICE_BYTES));
        sent += INFLATE_SLICE_BYTES;
      },
    },
    { highWaterMark: 0 },
  );
  const reader = slices.pipeThrough(stream).getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw new Error('part of it is missing or changed.');
    });
    if (done) break;
    size += value.length;
    if (size > MAX_JSON_BYTES) {
      reader.cancel().catch(() => {});
      throw new Error(TOO_LARGE);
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
