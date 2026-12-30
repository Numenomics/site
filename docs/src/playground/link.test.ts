import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { MAX_JSON_BYTES, MAX_PAYLOAD_CHARS, readLink, writeLink } from './link.ts';

const PAGE = 'https://numenomics.com/docs/playground/';
const encode = (value: unknown) =>
  `#v1-raw=${Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url')}`;
const deflated = (bytes: Uint8Array | string) =>
  `#v1=${deflateRawSync(bytes).toString('base64url')}`;

// Written by `playgroundUrl` in eval/web/source.js of Numenomics/apin#147.
const fixtures = {
  withData: {
    v1: '#v1=VY5taoQwEECvMsyvXZiFzZZtbY7gFWKQVKcq5GMxcUHEpXfoDXuSolWW5sfADO89MqE3jlEid02bIFZtCDZCxT5xzzX8fH1D4piQMIahrxbUhZotrEK5CeUuqFwfRgk9G6tyTRC7xhkJtxC71N1Z5foIU-EBANwAD_Chd8YezgTX4985meHJwwNaYz_LygxVOx525mZNYmig85DvudVtORnV6GfYDbQUN2954SNyf2cY_3G7uf1YNXpT5sLPhUfC2iSDcsIcZUY4olSXjDI6vdAbnQQJEhmJiyZcAyiVuJI4k3glIeh9GcuW6Xn-BQ',
    raw: '#v1-raw=eyJuYW1lIjoiZWlnaHQgc2Nob29scyBjZW50ZXJlZCDigJMgdGVzdCIsInNvdXJjZSI6Im1vZGVsIGVpZ2h0X3NjaG9vbHNfY2VudGVyZWRbSl0oeTogcmVhbFtKXSwgc2lnbWE6IHBvc2l0aXZlW0pdKSB7XG4gICAgbXUgfiBub3JtYWwoMCwgNSlcbiAgICB0YXU6IHBvc2l0aXZlIH4gaGFsZl9jYXVjaHkoNSlcbiAgICBwbGF0ZSBnIGluIEoge1xuICAgICAgICB0aGV0YVtnXSB-IG5vcm1hbChtdSwgdGF1KVxuICAgICAgICBvYnNlcnZlIHlbZ10gfiBub3JtYWwodGhldGFbZ10sIHNpZ21hW2ddKVxuICAgIH1cbn1cbiIsImRhdGEiOnsiSiI6OCwieSI6WzI4LDgsLTMsNywtMSwxLDE4LDEyXSwic2lnbWEiOlsxNSwxMCwxNiwxMSw5LDExLDEwLDE4XX19',
  },
  withoutData: {
    v1: '#v1=dVPBbtswDP2VB5_sxrWdAL0E6Gno1QPW7eRkhmzRsQBZ9CQ5WFC02D_sD_clg2KnaYtNgA7ke-QjKeopMmKgaBs1p2ED7jpHHmz0CX9-_YYn56M0cjzZNpAGlqQRqPVMrQO1KlOUNckDuX28MwBgWNJ6C2Uk_azKfXWB0yu8-T98CpCvyov9sMXITnl1pKvTtUIrc6g70Xq2V8bOJHiaKQ15UeAFhu0gdFykWCdLsDoM4hqDF_RCd_VCvLBsz1tMRnm8nHPFRXaXosjuFtz35MUWloSuyv0_hcZevSV0Wvh4gVo2R9ZHkrUl3MP9sD5e4zaoJriZk2M1-23PyD-0HEhjrxYdLTxBQRmUl_bD4caRPRJOlQr6Iyvn2NSaD3G4D5XaJ1gtk1q9qylE3MyTWip-fqtFZ6354d4qjuzJeCV0PPYqweoet0V2hxsEuzovRkX7PW5xsTfBTvAdm_cy_DHRPN5aj7KL3TSc_SmK8CRFsQ7FTkPMhlxcJkmyM887E6WRYR9292tPkMILKAfDHsq0epIkM7wiYfeVQ0e-7UmiszyEFfFkFVvZQBh5ibYklfNWNZMniZ4sZXgkQu_96LZ5flC-n5qs5SEvp4EMD6p1uRiVyRvNTT4IZfLzd3J50M4fP3_78unhMRtk9PwX',
  },
};

test('reads both forms that eval.numenomics.com writes', async () => {
  const packed = await readLink(fixtures.withData.v1);
  const raw = await readLink(fixtures.withData.raw);
  assert.deepEqual(packed, raw);
  assert.equal(packed?.name, 'eight schools centered – test');
  assert.match(packed?.source ?? '', /^[\s\S]*model /);
  assert.deepEqual(Object.keys(packed?.data ?? {}), ['J', 'y', 'sigma']);
});

test('reads a link whose data was left out', async () => {
  const model = await readLink(fixtures.withoutData.v1);
  assert.equal(model?.data, undefined);
  assert.match(model?.note ?? '', /not included/);
});

test('writes the same bytes as eval.numenomics.com', async () => {
  const model = await readLink(fixtures.withData.raw);
  assert.ok(model);
  // `undefined` would select the default, so pass a class that cannot be constructed.
  const none = null as unknown as typeof CompressionStream;
  assert.equal(await writeLink(PAGE, model, none), PAGE + fixtures.withData.raw);
  const packed = await writeLink(PAGE, model);
  const json = (url: string) =>
    inflateRawSync(Buffer.from(url.split('#v1=')[1], 'base64url')).toString();
  assert.equal(json(packed), json(fixtures.withData.v1));
});

test('keeps text and numbers exactly', async () => {
  const model = {
    name: 'R̂ – “ünïcode” 🎲',
    source: 'model m[] {\n\tmu ~ normal(0, 1) // <script>\n}\n',
    data: { y: [1e-300, -0.1, 12345678901, 1 / 3], nested: { a: [[1, 2], [3, 4]] } },
    note: 'See https://github.com/Numenomics/apin',
  };
  assert.deepEqual(await readLink(new URL(await writeLink(PAGE, model)).hash), model);
  const large = { source: 'x', data: { y: Array.from({ length: 60_000 }, (_, i) => i / 7) } };
  assert.deepEqual(await readLink(new URL(await writeLink(PAGE, large)).hash), large);
});

test('ignores fragments that are not playground links', async () => {
  for (const hash of ['', '#', '#notes', '#v2=abc', '#v1', '#xv1=abc']) {
    assert.equal(await readLink(hash), null, hash);
  }
});

test('explains what is wrong with a damaged link', async () => {
  const { v1 } = fixtures.withData;
  const changed = /missing or changed/;
  await assert.rejects(readLink('#v1='), changed);
  await assert.rejects(readLink('#v1=%%%'), changed);
  await assert.rejects(readLink('#v1=A'), changed);
  await assert.rejects(readLink(v1.slice(0, 200)), changed);
  await assert.rejects(readLink(`${v1.slice(0, 60)}zzzz${v1.slice(64)}`));
  await assert.rejects(readLink(encode('{"source":')), /not valid JSON/);
  await assert.rejects(readLink('#v1-raw=_w'), /not valid JSON/);
  await assert.rejects(readLink(encode([])), /no model source/);
  await assert.rejects(readLink(encode({ source: 3 })), /no model source/);
  await assert.rejects(readLink(encode({ source: 'm', data: [1] })), /not a JSON object/);
});

test('drops a name or note that is not text', async () => {
  assert.deepEqual(await readLink(encode({ source: 'm', name: 3, note: {}, data: null })), {
    source: 'm',
  });
});

test('refuses a small link that unpacks to a huge one', async () => {
  await assert.rejects(readLink(deflated(Buffer.alloc(64 * 1024 * 1024, 32))), /too large/);
});

test('refuses a link that is too long before decoding it', async (t) => {
  const atob = t.mock.method(globalThis, 'atob');
  const inflate = t.mock.method(globalThis, 'DecompressionStream');
  for (const form of ['v1', 'v1-raw']) {
    // Not base64url, so any decoding would report damage and not the size.
    await assert.rejects(readLink(`#${form}=${'%'.repeat(MAX_PAYLOAD_CHARS + 1)}`), /too large/);
    await assert.rejects(readLink(`#${form}=${'%'.repeat(MAX_PAYLOAD_CHARS)}`), /missing or changed/);
  }
  assert.equal(atob.mock.callCount() + inflate.mock.callCount(), 0);
});

test('stops unpacking soon after the limit', async (t) => {
  const Real = globalThis.DecompressionStream;
  let unpacked = 0;
  t.mock.method(globalThis, 'DecompressionStream', function (format: CompressionFormat) {
    const { readable, writable } = new Real(format);
    const count = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        unpacked += chunk.length;
        controller.enqueue(chunk);
      },
    });
    return { writable, readable: readable.pipeThrough(count) };
  });
  const bomb = deflated(Buffer.alloc(256 * 1024 * 1024));
  assert.ok(bomb.length < MAX_PAYLOAD_CHARS);
  await assert.rejects(readLink(bomb), /too large/);
  assert.ok(unpacked > MAX_JSON_BYTES && unpacked < 2 * MAX_JSON_BYTES, `${unpacked} bytes`);
});

test('writes only links that it can read', async () => {
  const none = null as unknown as typeof CompressionStream;
  // Compresses to almost nothing, but unpacks to more than the limit.
  await assert.rejects(writeLink(PAGE, { source: 'x'.repeat(MAX_JSON_BYTES) }), /too large/);
  // Within the JSON limit, but too long as text.
  const wide = { source: 'x'.repeat(MAX_PAYLOAD_CHARS) };
  await assert.rejects(writeLink(PAGE, wide, none), /too large/);
  assert.deepEqual(await readLink(new URL(await writeLink(PAGE, wide)).hash), wide);
  // The longest raw link that fits, and one character more.
  const room = Math.floor((MAX_PAYLOAD_CHARS * 3) / 4) - JSON.stringify({ source: '' }).length;
  const longest = { source: 'x'.repeat(room) };
  assert.deepEqual(await readLink(new URL(await writeLink(PAGE, longest, none)).hash), longest);
  await assert.rejects(writeLink(PAGE, { source: 'x'.repeat(room + 1) }, none), /too large/);
});
