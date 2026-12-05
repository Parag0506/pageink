/**
 * Built-ins the modern PDF.js build uses that the oldest supported browsers
 * lack: Chrome and Edge 119, Firefox 140 and Safari 17 (build/targets.ts).
 * Each one is added only when the browser does not have it, in plain code,
 * with the name it has in the standard. The viewer page and the worker import
 * this before PDF.js. test/builtins.test.ts checks that every built-in the
 * shipped PDF.js uses is either in every supported browser or added here.
 */

type Fn = (...args: never[]) => unknown;
type Bag = Record<string, unknown>;

/** The global Iterator, which the TypeScript library here knows only as a type. */
declare const Iterator: { prototype: Bag };

/** A property the way the standard built-ins have them: writable, not enumerable. */
const method = (value: unknown): PropertyDescriptor => ({ value, writable: true, configurable: true });

const missing = (owner: unknown, name: string): boolean => typeof (owner as Bag)[name] !== 'function';

/** The exact sum of the numbers, rounded once at the end (the algorithm of Python's math.fsum). */
function sumPrecise(items: Iterable<unknown>): number {
  const partials: number[] = [];
  let allNegativeZero = true;
  let posInf = false;
  let negInf = false;
  let nan = false;
  for (const item of items) {
    if (typeof item !== 'number') throw new TypeError('Math.sumPrecise takes numbers only');
    let x = item;
    if (!Object.is(x, -0)) allNegativeZero = false;
    if (Number.isNaN(x)) nan = true;
    else if (x === Infinity) posInf = true;
    else if (x === -Infinity) negInf = true;
    if (!Number.isFinite(x)) continue;
    let i = 0;
    for (let y of partials) {
      if (Math.abs(x) < Math.abs(y)) [x, y] = [y, x];
      const hi = x + y;
      const lo = y - (hi - x);
      if (lo !== 0) partials[i++] = lo;
      x = hi;
    }
    partials.length = i;
    partials.push(x);
  }
  if (nan || (posInf && negInf)) return Number.NaN;
  if (posInf) return Infinity;
  if (negInf) return -Infinity;
  if (allNegativeZero) return -0;
  let n = partials.length;
  if (n === 0) return 0;
  let hi = partials[--n]!;
  let lo = 0;
  while (n > 0) {
    const x = hi;
    const y = partials[--n]!;
    hi = x + y;
    lo = y - (hi - x);
    if (lo !== 0) break;
  }
  // Round half to even across the partials that were not added.
  const next = partials[n - 1];
  if (n > 0 && next !== undefined && ((lo < 0 && next < 0) || (lo > 0 && next > 0))) {
    const y = lo * 2;
    const x = hi + y;
    if (y === x - hi) hi = x;
  }
  return hi;
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

type Base64Options = { alphabet?: 'base64' | 'base64url'; omitPadding?: boolean };

/** Adds the missing built-ins. Returns the names it added. */
export function installCompat(): string[] {
  const added: string[] = [];

  if (missing(Promise, 'withResolvers')) {
    Object.defineProperty(
      Promise,
      'withResolvers',
      method(() => {
        let resolve!: (v: unknown) => void;
        let reject!: (e: unknown) => void;
        const promise = new Promise((a, b) => {
          resolve = a;
          reject = b;
        });
        return { promise, resolve, reject };
      }),
    );
    added.push('Promise.withResolvers');
  }

  if (missing(Promise, 'try')) {
    Object.defineProperty(
      Promise,
      'try',
      method((fn: Fn, ...args: never[]) => new Promise((resolve) => resolve(fn(...args)))),
    );
    added.push('Promise.try');
  }

  if (typeof AbortSignal !== 'undefined' && missing(AbortSignal, 'any')) {
    Object.defineProperty(
      AbortSignal,
      'any',
      method((signals: AbortSignal[]) => {
        const ac = new AbortController();
        for (const s of signals) {
          if (s.aborted) {
            ac.abort(s.reason);
            break;
          }
          s.addEventListener('abort', () => ac.abort(s.reason), { once: true, signal: ac.signal });
        }
        return ac.signal;
      }),
    );
    added.push('AbortSignal.any');
  }

  if (missing(ArrayBuffer.prototype, 'transferToFixedLength')) {
    // A copy, not a move: the old buffer stays usable, which PDF.js never relies on.
    Object.defineProperty(
      ArrayBuffer.prototype,
      'transferToFixedLength',
      method(function (this: ArrayBuffer, n?: number) {
        const len = n ?? this.byteLength;
        const out = new ArrayBuffer(len);
        new Uint8Array(out).set(new Uint8Array(this, 0, Math.min(len, this.byteLength)));
        return out;
      }),
    );
    added.push('ArrayBuffer.prototype.transferToFixedLength');
  }

  if (missing(Math, 'sumPrecise')) {
    Object.defineProperty(Math, 'sumPrecise', method(sumPrecise));
    added.push('Math.sumPrecise');
  }

  if (missing(URL, 'parse')) {
    Object.defineProperty(
      URL,
      'parse',
      method((url: string, base?: string) => {
        try {
          return new URL(url, base);
        } catch {
          return null;
        }
      }),
    );
    added.push('URL.parse');
  }

  if (missing(Map.prototype, 'getOrInsert')) {
    Object.defineProperty(
      Map.prototype,
      'getOrInsert',
      method(function (this: Map<unknown, unknown>, key: unknown, value: unknown) {
        if (!this.has(key)) this.set(key, value);
        return this.get(key);
      }),
    );
    added.push('Map.prototype.getOrInsert');
  }
  if (missing(Map.prototype, 'getOrInsertComputed')) {
    Object.defineProperty(
      Map.prototype,
      'getOrInsertComputed',
      method(function (this: Map<unknown, unknown>, key: unknown, compute: (k: unknown) => unknown) {
        if (typeof compute !== 'function') throw new TypeError('getOrInsertComputed needs a function');
        if (!this.has(key)) this.set(key, compute(key));
        return this.get(key);
      }),
    );
    added.push('Map.prototype.getOrInsertComputed');
  }
  if (missing(WeakMap.prototype, 'getOrInsert')) {
    Object.defineProperty(
      WeakMap.prototype,
      'getOrInsert',
      method(function (this: WeakMap<object, unknown>, key: object, value: unknown) {
        if (!this.has(key)) this.set(key, value);
        return this.get(key);
      }),
    );
    added.push('WeakMap.prototype.getOrInsert');
  }
  if (missing(WeakMap.prototype, 'getOrInsertComputed')) {
    Object.defineProperty(
      WeakMap.prototype,
      'getOrInsertComputed',
      method(function (this: WeakMap<object, unknown>, key: object, compute: (k: object) => unknown) {
        if (typeof compute !== 'function') throw new TypeError('getOrInsertComputed needs a function');
        if (!this.has(key)) this.set(key, compute(key));
        return this.get(key);
      }),
    );
    added.push('WeakMap.prototype.getOrInsertComputed');
  }

  if (missing(Set.prototype, 'intersection')) {
    Object.defineProperty(
      Set.prototype,
      'intersection',
      method(function (this: Set<unknown>, other: { has(v: unknown): boolean }) {
        const out = new Set();
        for (const v of this) if (other.has(v)) out.add(v);
        return out;
      }),
    );
    added.push('Set.prototype.intersection');
  }

  if (typeof Blob !== 'undefined' && missing(Blob.prototype, 'bytes')) {
    Object.defineProperty(
      Blob.prototype,
      'bytes',
      method(async function (this: Blob) {
        return new Uint8Array(await this.arrayBuffer());
      }),
    );
    added.push('Blob.prototype.bytes');
  }
  if (typeof Response !== 'undefined' && missing(Response.prototype, 'bytes')) {
    Object.defineProperty(
      Response.prototype,
      'bytes',
      method(async function (this: Response) {
        return new Uint8Array(await this.arrayBuffer());
      }),
    );
    added.push('Response.prototype.bytes');
  }

  if (missing(Uint8Array, 'fromBase64')) {
    Object.defineProperty(
      Uint8Array,
      'fromBase64',
      method((text: string, options: Base64Options = {}) => {
        if (typeof text !== 'string') throw new TypeError('fromBase64 takes a string');
        let s = text.replace(/[\t\n\f\r ]/g, '');
        if (options.alphabet === 'base64url') s = s.replace(/-/g, '+').replace(/_/g, '/');
        const bin = atob(s);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
      }),
    );
    added.push('Uint8Array.fromBase64');
  }
  if (missing(Uint8Array.prototype, 'toBase64')) {
    Object.defineProperty(
      Uint8Array.prototype,
      'toBase64',
      method(function (this: Uint8Array, options: Base64Options = {}) {
        let out = '';
        for (let i = 0; i < this.length; i += 3) {
          const a = this[i]!;
          const b = this[i + 1];
          const c = this[i + 2];
          out += BASE64[a >> 2]!;
          out += BASE64[((a & 3) << 4) | ((b ?? 0) >> 4)]!;
          out += b === undefined ? '=' : BASE64[((b & 15) << 2) | ((c ?? 0) >> 6)]!;
          out += c === undefined ? '=' : BASE64[c & 63]!;
        }
        if (options.alphabet === 'base64url') out = out.replace(/\+/g, '-').replace(/\//g, '_');
        if (options.omitPadding) out = out.replace(/=+$/, '');
        return out;
      }),
    );
    added.push('Uint8Array.prototype.toBase64');
  }
  if (missing(Uint8Array.prototype, 'toHex')) {
    Object.defineProperty(
      Uint8Array.prototype,
      'toHex',
      method(function (this: Uint8Array) {
        let out = '';
        for (const byte of this) out += byte.toString(16).padStart(2, '0');
        return out;
      }),
    );
    added.push('Uint8Array.prototype.toHex');
  }

  added.push(...installIteratorHelpers());
  return added;
}

/**
 * The iterator helpers (Chrome 122, Safari 18.4). PDF.js also reads the global
 * Iterator when it loads, which Safari 17 and Chrome 119 do not have. Every
 * built-in iterator and every generator inherits from Iterator.prototype, so
 * methods added there reach them all. Arrays are not affected.
 */
function installIteratorHelpers(): string[] {
  const added: string[] = [];
  const g = globalThis as unknown as Bag;
  if (typeof g.Iterator !== 'function') {
    const proto = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())) as object;
    // The standard Iterator cannot be called, only extended.
    const Iterator = function Iterator(this: unknown) {
      if (new.target === undefined || new.target === Iterator) throw new TypeError('Iterator is abstract');
    };
    Object.defineProperty(Iterator, 'prototype', { value: proto });
    Object.defineProperty(globalThis, 'Iterator', method(Iterator));
    added.push('Iterator');
  }
  const I = (g.Iterator as { prototype: Iterator<unknown> & Bag }).prototype;
  type It = Iterator<unknown> & Iterable<unknown>;
  type Each = (value: unknown, index: number) => unknown;
  const need = (name: string): boolean => {
    if (!missing(I, name)) return false;
    added.push(`Iterator.prototype.${name}`);
    return true;
  };
  /** The function, or a TypeError now, as the standard does, not at the first step. */
  const callable = <F>(fn: F): F => {
    if (typeof fn !== 'function') throw new TypeError('An iterator helper needs a function');
    return fn;
  };
  /** A count of 0 or more, or a RangeError now. */
  const count = (limit: unknown): number => {
    const n = Number(limit);
    if (Number.isNaN(n) || n < 0) throw new RangeError('An iterator helper needs a count of 0 or more');
    return n;
  };

  if (need('map'))
    Object.defineProperty(
      Iterator.prototype,
      'map',
      method(function (this: It, fn: Each) {
        callable(fn);
        return (function* (source: It) {
          let i = 0;
          for (const v of source) yield fn(v, i++);
        })(this);
      }),
    );
  if (need('filter'))
    Object.defineProperty(
      Iterator.prototype,
      'filter',
      method(function (this: It, fn: Each) {
        callable(fn);
        return (function* (source: It) {
          let i = 0;
          for (const v of source) if (fn(v, i++)) yield v;
        })(this);
      }),
    );
  if (need('take'))
    Object.defineProperty(
      Iterator.prototype,
      'take',
      method(function (this: It, limit: number) {
        const n = count(limit);
        return (function* (source: It) {
          let left = n;
          if (left === 0) return;
          for (const v of source) {
            yield v;
            if (--left <= 0) return;
          }
        })(this);
      }),
    );
  if (need('drop'))
    Object.defineProperty(
      Iterator.prototype,
      'drop',
      method(function (this: It, limit: number) {
        const n = count(limit);
        return (function* (source: It) {
          let left = n;
          for (const v of source) {
            if (left > 0) left--;
            else yield v;
          }
        })(this);
      }),
    );
  if (need('flatMap'))
    Object.defineProperty(
      Iterator.prototype,
      'flatMap',
      method(function (this: It, fn: (value: unknown, index: number) => Iterable<unknown>) {
        callable(fn);
        return (function* (source: It) {
          let i = 0;
          for (const v of source) yield* fn(v, i++);
        })(this);
      }),
    );
  if (need('reduce'))
    Object.defineProperty(
      Iterator.prototype,
      'reduce',
      method(function (
        this: It,
        fn: (acc: unknown, value: unknown, index: number) => unknown,
        ...init: unknown[]
      ) {
        callable(fn);
        let i = 0;
        let empty = init.length === 0;
        let acc = init[0];
        for (const v of this) {
          if (empty) {
            acc = v;
            empty = false;
          } else acc = fn(acc, v, i);
          i++;
        }
        if (empty) throw new TypeError('reduce of an empty iterator with no start value');
        return acc;
      }),
    );
  if (need('toArray'))
    Object.defineProperty(
      Iterator.prototype,
      'toArray',
      method(function (this: It) {
        return [...this];
      }),
    );
  if (need('forEach'))
    Object.defineProperty(
      Iterator.prototype,
      'forEach',
      method(function (this: It, fn: Each) {
        callable(fn);
        let i = 0;
        for (const v of this) fn(v, i++);
      }),
    );
  if (need('some'))
    Object.defineProperty(
      Iterator.prototype,
      'some',
      method(function (this: It, fn: Each) {
        callable(fn);
        let i = 0;
        for (const v of this) if (fn(v, i++)) return true;
        return false;
      }),
    );
  if (need('every'))
    Object.defineProperty(
      Iterator.prototype,
      'every',
      method(function (this: It, fn: Each) {
        callable(fn);
        let i = 0;
        for (const v of this) if (!fn(v, i++)) return false;
        return true;
      }),
    );
  if (need('find'))
    Object.defineProperty(
      Iterator.prototype,
      'find',
      method(function (this: It, fn: Each) {
        callable(fn);
        let i = 0;
        for (const v of this) if (fn(v, i++)) return v;
        return undefined;
      }),
    );
  return added;
}

installCompat();
