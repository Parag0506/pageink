/**
 * Deep checks for records that come from storage, a synced folder or an archive.
 * Any of these may have been edited by hand or written by a hostile tool, so every
 * field is checked and copied into a fresh object. Unknown fields are left behind.
 * A part of a note that only helps to place it is left out alone when it fails, and the note
 * stays. A note that fails elsewhere is left out of the clean copy and kept, as it was, for the
 * store to write back. A record whose own fields are bad is refused whole.
 * The checks are small combinators because this code is in the view chunk on every page with ink.
 */
import type { FrameRef, InkConfig, Note, PageRecord, Tombstone } from '../types';

/** Generous caps. Real records stay far below them. */
export const LIMITS = {
  text: 4096,
  urls: 256,
  title: 2000,
  notes: 5000,
  strokes: 5000,
  /** Points per stroke. pts holds three numbers per point. */
  points: 20000,
  d: 400_000,
  deleted: 200_000,
  /** Thumbnail data address, in characters. */
  thumb: 8192,
  /** Largest absolute coordinate or size. */
  coord: 1e7,
} as const;

/** Ids are short and plain. `~` joins a note id and a time in derived ids (FORMAT "Merge"). */
export const ID = /^[\w.:~-]{1,160}$/;
const COLOR = /^((ink|hi)-\d\d?|#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8}))$/i;
/** Only M L Q C Z commands, in either case, and numbers. */
const PATH = /^([MLQCZ]|[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?|[\s,])*$/i;
const THUMB = /^data:image\/(png|jpeg|webp);base64,[\w+/]+={0,2}$/;
const SLOT = /^[\da-z]{1,16}(\.[1-9]\d?)?$/;

/**
 * A check returns the clean value or throws with the path of the field that failed. With an empty
 * path no field names are built: a check runs that way first, since a record holds thousands of
 * fields, and again with names only to word the failure.
 */
type Check<T = unknown> = (v: unknown, at: string) => T;
/** How many field names have been built. A test reads it: a good record builds none. */
export const built = { names: 0 };
const sub = (at: string, k: string | number): string => {
  if (!at) return '';
  built.names++;
  return `${at}.${k}`;
};

const no = (at: string): never => {
  throw new TypeError(at);
};
const why = (e: unknown) => (e instanceof TypeError ? `bad ${e.message}` : String(e));

/**
 * Set while a part that failed is checked again with field names. Then an optional field that
 * fails is left out and named here, and the rest of its object is kept (FORMAT "Reading stored data").
 */
let fixes: string[] | undefined;
const is =
  <T>(ok: (v: unknown) => boolean): Check<T> =>
  (v, at) =>
    ok(v) ? (v as T) : no(at);

const str = (max: number = LIMITS.text, re?: RegExp) =>
  is<string>((v) => typeof v === 'string' && v.length <= max && (!re || re.test(v)));
const num = (min: number = -LIMITS.coord, max: number = LIMITS.coord) =>
  is<number>((v) => typeof v === 'number' && v >= min && v <= max);
const oneOf = (...xs: string[]) => is<string>((v) => xs.includes(v as string));
/** Epoch ms, up to the year 2400. */
const time = num(0, 136e11);
const id = str(160, ID);
const color = str(12, COLOR);
/** A flag stored as 1. */
const one = num(1, 1);

const list =
  <T>(each: Check<T>, max: number): Check<T[]> =>
  (v, at) =>
    Array.isArray(v) && v.length <= max ? v.map((x, i) => each(x, sub(at, i))) : no(at);

/** An object with these fields. Keys ending in `?` may be absent. Others are left behind. */
const obj =
  <T>(shape: Record<string, Check>): Check<T> =>
  (v, at) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return no(at);
    const out: Record<string, unknown> = {};
    for (const [k, check] of Object.entries(shape)) {
      const name = k.replace('?', '');
      const x = (v as Record<string, unknown>)[name];
      const opt = k.endsWith('?');
      if (x === undefined && opt) continue;
      let c: unknown;
      try {
        c = check(x, sub(at, name));
      } catch (e) {
        if (!opt || !fixes) throw e;
        fixes.push(why(e));
        continue;
      }
      if (c !== undefined || !opt) out[name] = c;
    }
    return out as T;
  };

/** In the second check, a value read another way than it is stored: it is named in `fixes`. */
const fix = <T>(at: string, v: T): T => {
  fixes?.push(`bad ${at}`);
  return v;
};
/**
 * A structural address. In the second check, one too long to keep is read as no address: the note
 * is found by its words, or waits in the tray.
 */
const addr: Check = (v, at) =>
  fixes && typeof v === 'string' && v.length > 8192 ? fix(at, '') : str(8192)(v, at);
const path = obj({ 'id?': str(), css: addr, xpath: addr });
/**
 * The same check as a list of numbers, in one loop: a record holds thousands of them, and the
 * viewer checks the record before the page's first paint with ink, so no field name is built
 * for a number unless it fails.
 */
const pts: Check<number[]> = (v, at) => {
  if (!Array.isArray(v) || v.length > LIMITS.points * 3) return no(at);
  const a = new Array<number>(v.length);
  for (let i = 0; i < v.length; i++) {
    const x: unknown = v[i];
    if (typeof x !== 'number' || !(x >= -1e8 && x <= 1e8) || x % 1) return no(sub(at, i));
    a[i] = x;
  }
  return a.length % 3 ? no(at) : a;
};

/**
 * A number with a range. In the second check, one out of range is read at the nearest end. A box
 * level's `x` or `y` so read keeps the level, so `n` and the text round `up[n - 1]` keep their
 * meaning, and the note is placed exactly while its box is found.
 */
const clamp =
  (min: number, max: number): Check =>
  (v, at) =>
    fixes && typeof v === 'number' && (v < min || v > max)
      ? fix(at, v < min ? min : max)
      : num(min, max)(v, at);
const share = clamp(-10, 10);
const boxOf = obj<{ up: unknown[]; n: number }>({
  up: list(obj({ tag: str(40), 'id?': str(), x: share, y: share, w: num(0), h: num(0) }), 8),
  n: num(0, 8),
  pre: str(),
  post: str(),
  path,
  'doc?': obj({ tag: str(40), t: str(), x: num(), y: num() }),
  // What the ink is on in the frame's document (FrameRef): an anchor there, checked as one.
  's?': obj({
    q: list(num(0, 999), 9),
    x: num(),
    y: num(),
    'e?': str(),
    'r?': (v, at) => ref(v, at),
    'h?': one,
  }),
  'th?': oneOf('light', 'dark'),
});
/**
 * An embedded box (Anchor.box, Anchor.frame.box). It has at least one level, and `n` counts levels
 * of `up`, so it is never more than there are.
 */
const box: Check = (v, at) => {
  const b = boxOf(v, at);
  return b.up.length && b.n <= b.up.length ? b : no(sub(at, 'up'));
};

const anchor = obj({
  type: oneOf('text', 'block', 'media', 'viewport'),
  quote: obj({ exact: str(), prefix: str(), suffix: str() }),
  path,
  pos: obj({ start: num(0, 1e9), end: num(0, 1e9) }),
  hash: str(128),
  place: oneOf('on', 'left', 'right', 'above', 'below'),
  'media?': obj({ src: str(), alt: str(), caption: str() }),
  'scroller?': path,
  'frame?': obj({ url: str(), path, 'box?': box }),
  'frac?': obj({ x: num(-10, 10), y: num(-10, 10) }),
  'link?': str(),
  'live?': obj({ tag: str(40), x: num(), y: num(), pre: str(), post: str() }),
  'box?': box,
  'refs?': list(
    obj({
      css: str(8192),
      h: str(128),
      'x?': num(),
      'y?': num(),
      'k?': num(1, 6),
      'e?': str(2, /^(?:[tb][lcr]|[lr])$/),
      'w?': num(0),
      't?': str(128),
      'f?': one,
      's?': one,
    }),
    8,
  ),
});
const frame = obj({ w: num(0), h: num(0), fontPx: num(0), viewportW: num(0) });
/** FrameRef: the anchor in a frame's document is checked as any anchor. */
const ref: Check = obj({ a: anchor, f: frame, x: num(), y: num() });
/** A FrameRef a frame sent, checked as a stored one, else undefined. */
export const frameRef = (v: unknown): FrameRef | undefined => {
  try {
    return ref(v, '') as FrameRef;
  } catch {
    return undefined;
  }
};

const note = obj<Note>({
  id,
  createdAt: time,
  updatedAt: time,
  device: str(128),
  kind: oneOf('ink', 'textmark'),
  anchor,
  frame,
  strokes: list(
    obj({
      id,
      t: time,
      tool: oneOf('pen', 'hi'),
      color,
      w: clamp(0, 1000),
      pts,
      d: str(LIMITS.d, PATH),
    }),
    LIMITS.strokes,
  ),
  'mark?': obj({ style: oneOf('highlight', 'underline', 'strike'), color }),
  // A thumbnail that is not a small picture is left out below. The note stays.
  'thumb?': (v) => (typeof v === 'string' && v.length <= LIMITS.thumb && THUMB.test(v) ? v : undefined),
});

const head = obj<Omit<PageRecord, 'notes' | 'deleted'>>({
  // A page's key is its address, as long as the browser allows: it is never cut.
  key: is<string>((v) => typeof v === 'string' && v.length > 0),
  // In the second check, an address too long to keep, or past the cap, is left out.
  urls: (v, at) =>
    fixes && Array.isArray(v)
      ? fix(at, v.filter((u) => typeof u === 'string' && u.length <= LIMITS.text).slice(0, LIMITS.urls))
      : list(str(), LIMITS.urls)(v, at),
  updatedAt: time,
  'snapshot?': obj({ ref: str(), t: time }),
});
const tomb = obj<Tombstone>({ id, t: time });

export interface Cleaned {
  /** The clean record. Absent when the record as a whole cannot be read. */
  rec?: PageRecord;
  /** Why the whole record was refused. */
  problem?: string;
  /** True when the record is from a newer version of the format. Only then may a page not save. */
  newer?: boolean;
  /** One line per note or tombstone that was left out of `rec`. Each is kept for the store as it was. */
  dropped: string[];
  /** One line per part of a note that was left out or cut, with the note kept. */
  fixed: string[];
}

/**
 * Records this check built itself, whole. They live only in this script's memory, which no
 * page can reach, and the code never changes a record in place, so passing one in again (the
 * viewer's first read takes the copy its loader already checked) skips a second check.
 */
const checked = new WeakSet<object>();
/** For a clean record, the notes and tombstones its stored value had that could not be read, as they were. */
const kept = new WeakMap<PageRecord, { notes: unknown[]; deleted: unknown[] }>();
/**
 * `rec` with the notes and tombstones that `cleanRecord` left out of `from` added as they were
 * stored, so writing it back, exporting it or copying it to the folder never loses them.
 */
export const withLeft = (rec: PageRecord, from: PageRecord = rec): PageRecord => {
  const l = kept.get(from);
  return l
    ? ({ ...rec, notes: [...rec.notes, ...l.notes], deleted: [...rec.deleted, ...l.deleted] } as PageRecord)
    : rec;
};

/**
 * Check and copy a record. A note or tombstone that cannot be read is left out, listed in `dropped`
 * and kept as it was (`withLeft`). Parts of notes that only place them are left out alone (`fixed`).
 */
export function cleanRecord(v: unknown): Cleaned {
  const r: Cleaned = { dropped: [], fixed: [] };
  if (v && typeof v === 'object' && checked.has(v)) return { ...r, rec: v as PageRecord };
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  r.newer = typeof o.v === 'number' && o.v > 1;
  r.problem =
    o !== v || Array.isArray(v)
      ? 'not an object'
      : o.v !== 1
        ? `${r.newer ? 'newer' : 'unsupported'} version ${String(o.v).slice(0, 20)}`
        : !o.key || !Array.isArray(o.notes) || !Array.isArray(o.deleted)
          ? 'missing fields'
          : o.notes.length > LIMITS.notes || o.deleted.length > LIMITS.deleted
            ? 'too large'
            : undefined;
  if (r.problem) return r;
  /** Checked again with field names, to say which field failed and to keep what can be kept. */
  const again = <T>(check: Check<T>, x: unknown, at: string): T => {
    const n = r.fixed.length;
    fixes = r.fixed;
    try {
      return check(x, at);
    } catch (e) {
      r.fixed.length = n;
      throw e;
    } finally {
      fixes = undefined;
    }
  };
  const left = { notes: [] as unknown[], deleted: [] as unknown[] };
  const each = <T>(xs: unknown[], check: Check<T>, name: string, out: unknown[]): T[] =>
    xs.flatMap((x, i) => {
      try {
        return [check(x, '')];
      } catch {
        try {
          return [again(check, x, `${name} ${i}`)];
        } catch (e) {
          r.dropped.push(why(e));
          out.push(x);
          return [];
        }
      }
    });
  try {
    let h: ReturnType<typeof head>;
    try {
      h = head(o, '');
    } catch {
      h = again(head, o, 'record');
    }
    const rec: PageRecord = {
      ...h,
      v: 1,
      title: typeof o.title === 'string' ? o.title.slice(0, LIMITS.title) : '',
      notes: each(o.notes as unknown[], note, 'note', left.notes),
      deleted: each(o.deleted as unknown[], tomb, 'deleted', left.deleted),
    };
    if (r.dropped.length) kept.set(rec, left);
    else checked.add(rec);
    r.rec = rec;
  } catch (e) {
    r.problem = why(e);
  }
  return r;
}

/** Shape problem of a record, or null. Bad notes count as a problem here. */
export function recordProblem(v: unknown): string | null {
  const c = cleanRecord(v);
  return c.problem ?? c.dropped[0] ?? null;
}

/** JSON.parse that drops keys able to reach a prototype when the result is copied. */
export const safeParse = (text: string): unknown =>
  JSON.parse(text, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v));

/** A storage slot name: the hash of a key, with `.<n>` for an overflow slot. */
export const isSlot = (s: unknown): s is string => typeof s === 'string' && SLOT.test(s);

const bool = is<boolean>((v) => typeof v === 'boolean');
const hosts = list(str(253), 10_000);
const CONFIG: Record<string, Check> = {
  device: str(64, /^[\w-]+$/),
  off: hosts,
  modifier: oneOf('Alt', 'Control', 'Meta', 'none'),
  penReady: bool,
  hinted: bool,
  barHideMs: num(0, 36e5),
  penW: num(0.1, 100),
  hiW: num(0.1, 200),
  // The colours of the pen and the highlighter (slot 1 is no longer read), the eraser's mode and its radius.
  inks: list(color, 3),
  eraserMode: oneOf('whole', 'partial'),
  eraserR: num(2, 64),
  theme: oneOf('auto', 'light', 'dark'),
  folder: str(256),
  lastSync: time,
  pdf: bool,
  rememberDraw: bool,
  drawOn: hosts,
  penNeedsToggle: bool,
  touchDraw: oneOf('auto', 'pen', 'finger'),
  stylusSeen: bool,
  thumbs: bool,
  privateKeep: bool,
};

/** Settings from storage with every field checked. A field that fails is left out alone. */
export function cleanConfig(v: unknown): Partial<InkConfig> {
  const out: Record<string, unknown> = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, check] of Object.entries(CONFIG)) {
    try {
      out[k] = check((v as Record<string, unknown>)[k], k);
    } catch {
      // Missing or wrong: the default applies.
    }
  }
  return out as Partial<InkConfig>;
}
