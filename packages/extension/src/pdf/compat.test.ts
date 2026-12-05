import { afterEach, expect, test } from 'vitest';

type Bag = Record<string, unknown>;

/** Every built-in compat.ts may add, as [owner, name]. */
const iteratorProto = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())) as Bag;
const HELPERS = [
  'map',
  'filter',
  'take',
  'drop',
  'flatMap',
  'reduce',
  'toArray',
  'forEach',
  'some',
  'every',
  'find',
];
const SLOTS: [object, string][] = [
  [Promise, 'withResolvers'],
  [Promise, 'try'],
  [AbortSignal, 'any'],
  [ArrayBuffer.prototype, 'transferToFixedLength'],
  [Math, 'sumPrecise'],
  [URL, 'parse'],
  [Map.prototype, 'getOrInsert'],
  [Map.prototype, 'getOrInsertComputed'],
  [WeakMap.prototype, 'getOrInsert'],
  [WeakMap.prototype, 'getOrInsertComputed'],
  [Set.prototype, 'intersection'],
  [Blob.prototype, 'bytes'],
  [Response.prototype, 'bytes'],
  [Uint8Array, 'fromBase64'],
  [Uint8Array.prototype, 'toBase64'],
  [Uint8Array.prototype, 'toHex'],
  [globalThis, 'Iterator'],
  ...HELPERS.map((h) => [iteratorProto, h] as [object, string]),
];

// Node lacks some of these. Importing compat.ts adds them, so the snapshot is the page as PDF.js sees it.
const { installCompat } = await import('./compat');
const saved = SLOTS.map(([o, k]) => Object.getOwnPropertyDescriptor(o, k));

afterEach(() => {
  SLOTS.forEach(([o, k], i) => {
    const d = saved[i];
    if (d) Object.defineProperty(o, k, d);
    else delete (o as Bag)[k];
  });
});

/** A browser with none of them, as Safari 17.0 is for most. */
function strip(): void {
  for (const [o, k] of SLOTS) delete (o as Bag)[k];
}

const sum = (xs: Iterable<unknown>) =>
  (Math as unknown as { sumPrecise: (x: Iterable<unknown>) => number }).sumPrecise(xs);

test('adds nothing where the browser has everything', () => {
  expect(installCompat()).toEqual([]);
});

test('fills in everything on a browser with none of them, as plain methods', () => {
  strip();
  expect(installCompat()).toEqual([
    'Promise.withResolvers',
    'Promise.try',
    'AbortSignal.any',
    'ArrayBuffer.prototype.transferToFixedLength',
    'Math.sumPrecise',
    'URL.parse',
    'Map.prototype.getOrInsert',
    'Map.prototype.getOrInsertComputed',
    'WeakMap.prototype.getOrInsert',
    'WeakMap.prototype.getOrInsertComputed',
    'Set.prototype.intersection',
    'Blob.prototype.bytes',
    'Response.prototype.bytes',
    'Uint8Array.fromBase64',
    'Uint8Array.prototype.toBase64',
    'Uint8Array.prototype.toHex',
    'Iterator',
    ...HELPERS.map((h) => `Iterator.prototype.${h}`),
  ]);
  // Like the standard ones: not enumerable, so a for-in over a map or an array sees nothing new.
  for (const [o, k] of SLOTS) expect(Object.getOwnPropertyDescriptor(o, k)?.enumerable, k).toBe(false);
  expect(installCompat()).toEqual([]);
});

test('promises, signals, buffers and addresses', async () => {
  strip();
  installCompat();
  const P = Promise as unknown as Bag;
  const r = (P.withResolvers as () => { promise: Promise<number>; resolve: (v: number) => void })();
  r.resolve(3);
  expect(await r.promise).toBe(3);
  const tryIt = P.try as (f: (...a: number[]) => unknown, ...a: number[]) => Promise<unknown>;
  expect(await tryIt((a, b) => a! + b!, 2, 5)).toBe(7);
  await expect(
    tryIt(() => {
      throw new Error('sync');
    }),
  ).rejects.toThrow('sync');

  const a = new AbortController();
  const b = new AbortController();
  const any = AbortSignal.any([a.signal, b.signal]);
  expect(any.aborted).toBe(false);
  b.abort('stop');
  expect(any.aborted).toBe(true);
  expect(any.reason).toBe('stop');
  const done = new AbortController();
  done.abort('early');
  expect(AbortSignal.any([done.signal]).reason).toBe('early');

  const buf = new Uint8Array([1, 2, 3, 4]).buffer;
  const B = ArrayBuffer.prototype as unknown as Bag;
  const cut = (n?: number) => (B.transferToFixedLength as (n?: number) => ArrayBuffer).call(buf, n);
  expect([...new Uint8Array(cut(2))]).toEqual([1, 2]);
  expect([...new Uint8Array(cut(6))]).toEqual([1, 2, 3, 4, 0, 0]);
  expect(cut().byteLength).toBe(4);

  const parse = (URL as unknown as { parse: (u: string, b?: string) => URL | null }).parse;
  expect(parse('a/b', 'https://example.org/x/')?.href).toBe('https://example.org/x/a/b');
  expect(parse('not a url')).toBeNull();

  expect([...(await new Blob([new Uint8Array([7, 8])]).bytes())]).toEqual([7, 8]);
  expect([...(await new Response(new Uint8Array([9])).bytes())]).toEqual([9]);
});

test('maps, weak maps and sets', () => {
  strip();
  installCompat();
  type Up<K, V> = { getOrInsert(k: K, v: V): V; getOrInsertComputed(k: K, f: (k: K) => V): V };
  const m = new Map<string, number>() as Map<string, number> & Up<string, number>;
  expect(m.getOrInsert('a', 1)).toBe(1);
  expect(m.getOrInsert('a', 2)).toBe(1);
  let calls = 0;
  const f = (k: string) => {
    calls++;
    return k.length;
  };
  expect(m.getOrInsertComputed('abc', f)).toBe(3);
  expect(m.getOrInsertComputed('abc', f)).toBe(3);
  expect(calls).toBe(1);
  expect(() => m.getOrInsertComputed('x', 1 as never)).toThrow(TypeError);
  const key = {};
  const w = new WeakMap<object, number>() as WeakMap<object, number> & Up<object, number>;
  expect(w.getOrInsert(key, 4)).toBe(4);
  expect(w.getOrInsertComputed(key, () => 5)).toBe(4);
  expect(w.getOrInsertComputed({}, () => 6)).toBe(6);
  const s = new Set([1, 2, 3]) as Set<number> & { intersection(o: Set<number>): Set<number> };
  expect([...s.intersection(new Set([3, 2, 9]))]).toEqual([2, 3]);
});

test('Math.sumPrecise rounds once, at the end', () => {
  strip();
  installCompat();
  expect(sum([1e20, 0.1, -1e20])).toBe(0.1);
  expect(sum([0.1, 0.2, 0.3])).toBe(0.6);
  expect(0.1 + 0.2 + 0.3).not.toBe(0.6);
  expect(sum([1, 1e100, 1, -1e100])).toBe(2);
  // Round half to even: 2^53 + 1 is a tie between 2^53 and 2^53 + 2.
  expect(sum([2 ** 53, 1])).toBe(2 ** 53);
  expect(sum([2 ** 53, 1, 1e-300])).toBe(2 ** 53 + 2);
  expect(sum(new Uint8Array([200, 100, 50]))).toBe(350);
  expect(Object.is(sum([]), -0)).toBe(true);
  expect(Object.is(sum([-0, -0]), -0)).toBe(true);
  expect(Object.is(sum([-0, 0]), 0)).toBe(true);
  expect(sum([1, Number.NaN])).toBeNaN();
  expect(sum([Infinity, -Infinity])).toBeNaN();
  expect(sum([Infinity, 1])).toBe(Infinity);
  expect(() => sum([1, '2'])).toThrow(TypeError);
  // Random multiples of 1/1024 must match the same sum done exactly in BigInt.
  let seed = 7;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed / 2147483647 - 0.5) * 1e6;
  };
  for (let round = 0; round < 50; round++) {
    const xs = Array.from({ length: 40 }, () => Math.round(rand() * 1024) / 1024);
    const exact = xs.reduce((acc, x) => acc + BigInt(x * 1024), 0n);
    expect(sum(xs)).toBe(Number(exact) / 1024);
  }
});

test('base64 and hex match what Node writes', () => {
  strip();
  installCompat();
  const U = Uint8Array as unknown as { fromBase64: (s: string, o?: object) => Uint8Array };
  type Out = Uint8Array & { toBase64(o?: object): string; toHex(): string };
  for (const n of [0, 1, 2, 3, 4, 5, 255, 256]) {
    const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 255) as Out;
    const node = Buffer.from(bytes);
    expect(bytes.toBase64()).toBe(node.toString('base64'));
    expect(bytes.toBase64({ alphabet: 'base64url', omitPadding: true })).toBe(node.toString('base64url'));
    expect(bytes.toHex()).toBe(node.toString('hex'));
    expect([...U.fromBase64(node.toString('base64'))]).toEqual([...bytes]);
    expect([...U.fromBase64(node.toString('base64url'), { alphabet: 'base64url' })]).toEqual([...bytes]);
  }
  expect([...U.fromBase64('aGk=\n')]).toEqual([104, 105]);
});

test('iterator helpers on built-in iterators and generators, and arrays left alone', () => {
  strip();
  expect((globalThis as Bag).Iterator).toBeUndefined();
  installCompat();
  type F<R> = (x: number, i: number) => R;
  type H = {
    map(f: F<number>): H;
    filter(f: F<unknown>): H;
    take(n: number): H;
    drop(n: number): H;
    flatMap(f: F<Iterable<number>>): H;
    reduce(f: (a: number, b: number) => number, start?: number): number;
    toArray(): number[];
    forEach(f: F<void>): void;
    some(f: F<unknown>): boolean;
    every(f: F<unknown>): boolean;
    find(f: F<unknown>): number | undefined;
  };
  const it = () =>
    new Map([
      [1, 'a'],
      [2, 'b'],
      [3, 'c'],
      [4, 'd'],
    ]).keys() as unknown as H;
  const I = (globalThis as unknown as { Iterator: { prototype: object } }).Iterator;
  expect(Object.getPrototypeOf(Object.getPrototypeOf(it()))).toBe(I.prototype);
  expect(() => (I as unknown as () => void)()).toThrow(TypeError);
  expect(
    it()
      .filter((x) => x % 2 === 0)
      .toArray(),
  ).toEqual([2, 4]);
  expect(
    it()
      .map((x, i) => x * 10 + i)
      .toArray(),
  ).toEqual([10, 21, 32, 43]);
  expect(it().take(2).toArray()).toEqual([1, 2]);
  expect(it().drop(3).toArray()).toEqual([4]);
  expect(
    it()
      .flatMap((x) => [x, x])
      .take(3)
      .toArray(),
  ).toEqual([1, 1, 2]);
  expect(it().reduce((a, b) => a + b)).toBe(10);
  expect(it().reduce((a, b) => a + b, 5)).toBe(15);
  expect(it().some((x) => x === 3)).toBe(true);
  expect(it().every((x) => x > 0)).toBe(true);
  expect(it().find((x) => x > 2)).toBe(3);
  const seen: number[] = [];
  it().forEach((x) => void seen.push(x));
  expect(seen).toEqual([1, 2, 3, 4]);
  expect(() => it().take(-1)).toThrow(RangeError);
  expect(() => it().map(3 as never)).toThrow(TypeError);
  function* gen() {
    yield 1;
    yield 2;
  }
  expect((gen() as unknown as H).map((x) => x * 2).toArray()).toEqual([2, 4]);
  // An early stop closes the source iterator.
  let closed = false;
  function* source() {
    try {
      yield 1;
      yield 2;
    } finally {
      closed = true;
    }
  }
  expect((source() as unknown as H).find((x) => x === 1)).toBe(1);
  expect(closed).toBe(true);
  // What PDF.js adds on load now works.
  const proto = I.prototype as Bag;
  proto.join ??= function (this: Iterable<unknown>, sep: string) {
    return [...this].join(sep);
  };
  expect((it() as unknown as { join(s: string): string }).join('-')).toBe('1-2-3-4');
  delete proto.join;
  expect([1, 2].map((x) => x + 1)).toEqual([2, 3]);
  expect(Object.keys([].constructor.prototype)).toEqual([]);
});
