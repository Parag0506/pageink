/**
 * Input schemas of the tools. The SDK checks every call against them before a handler runs,
 * and the handlers check the few rules a schema cannot say. Objects are strict: an unknown
 * field is an error, not something quietly ignored.
 */

import { NEAR_MS } from 'pageink-core/brief';
import * as z from 'zod';
import { FILES_REFUSED, LOCAL_ONLY, type Policy, pageAllowed } from './policy';

/** Schemes open_page accepts. Everything else (javascript:, data:, chrome:, about:, ...) is refused. */
export const SCHEMES = ['http:', 'https:', 'file:'] as const;

/** Longest address open_page accepts. */
export const MAX_URL = 2048;

/** Longest wait for the person to draw, in seconds. */
export const MAX_WAIT_S = 120;

/**
 * How long the person must stop before a waiting get_ink_brief answers, in seconds. Strokes that
 * start within the notes' JOIN_MS (1.5 s) of the last one join its note, so a pause of that length is part
 * of drawing one thing. The default is more than three of those pauses, so a shape and the word
 * written after it, or a second shape a few seconds later, still come in one brief.
 */
export const QUIET_S = 5;
/** A word joins its shape when made within NEAR_MS (30 s). Waiting longer than that joins nothing more. */
export const MAX_QUIET_S = NEAR_MS / 1000;

/** A mark id from a brief: "m" and a number from 1. */
export const MARK_ID = /^m[1-9][0-9]{0,3}$/;

/** Schemes that are never opened, refused by name before anything else is read from the text. */
const NEVER_SCHEMES = new Set([
  'javascript',
  'vbscript',
  'data',
  'blob',
  'about',
  'chrome',
  'chrome-extension',
  'chrome-untrusted',
  'devtools',
  'view-source',
  'filesystem',
  'ftp',
  'ws',
  'wss',
  'mailto',
  'intent',
]);

export type UrlCheck = { ok: true; url: string } | { ok: false; why: string };

/**
 * Turn what the agent passed into an address to open, or say why not. A bare host such as
 * "localhost:5173" gets http://. A file path is refused: a local file is opened only as a file:
 * address inside a folder the person allowed. The address must pass `policy` (pageAllowed).
 */
export function checkUrl(given: string, policy: Policy = LOCAL_ONLY): UrlCheck {
  const raw = given.trim();
  if (!raw) return { ok: false, why: 'The address is empty.' };
  if (raw.length > MAX_URL) return { ok: false, why: `The address is longer than ${MAX_URL} characters.` };
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses.
  if (/[\u0000-\u001f\u007f]/.test(raw)) return { ok: false, why: 'The address holds control characters.' };
  if (/^([/\\~]|[a-z]:[/\\])/i.test(raw)) {
    return { ok: false, why: `A file path is not an address. ${FILES_REFUSED}` };
  }
  // A scheme that can never be opened is named as such, even when it looks like host:port
  // ("javascript:1").
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(raw)?.[1]?.toLowerCase();
  if (scheme && NEVER_SCHEMES.has(scheme)) {
    return { ok: false, why: `Only http:, https: and file: addresses can be opened, not ${scheme}:` };
  }
  let text = raw;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw) || /^[\w.-]+:\d+(\/|$)/.test(raw)) text = `http://${raw}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, why: `"${raw.slice(0, 200)}" is not an address.` };
  }
  if (!(SCHEMES as readonly string[]).includes(url.protocol)) {
    return { ok: false, why: `Only http:, https: and file: addresses can be opened, not ${url.protocol}` };
  }
  if (url.protocol !== 'file:' && !url.hostname) return { ok: false, why: 'The address has no host.' };
  if (url.username || url.password) {
    return { ok: false, why: 'Addresses with a user name or password in them are not opened.' };
  }
  const allowed = pageAllowed(url.href, policy);
  if (!allowed.ok) return { ok: false, why: allowed.why };
  return { ok: true, url: url.href };
}

const markId = z
  .string()
  .regex(MARK_ID, 'A mark id is "m" and a number, such as "m1", as the last brief gave it.')
  .describe('A mark id from the last brief, such as "m1".');

export const openPageInput = z.strictObject({
  url: z
    .string()
    .min(1)
    .max(MAX_URL)
    .describe(
      'The address to open, on this computer: http://localhost:5173 or http://127.0.0.1:8080/page.html. ' +
        'Other hosts and file: addresses only when the person allowed them when they set up pageink-mcp.',
    ),
});

export const reloadPageInput = z.strictObject({});

export const getBriefInput = z.strictObject({
  scope: z
    .enum(['since', 'selected'])
    .default('since')
    .describe(
      'since: the marks made or changed on this page since the link started (default). ' +
        'selected: only the marks the person selected with the lasso.',
    ),
  images: z
    .boolean()
    .default(true)
    .describe('Send the labelled picture of the page and the ink crops. Default true.'),
  wait: z
    .number()
    .int()
    .min(0)
    .max(MAX_WAIT_S)
    .default(0)
    .describe(
      `Seconds to wait for the person to draw, 0 to ${MAX_WAIT_S}. With a wait, the call returns once ` +
        'there is at least one mark and the person has stopped: the pen is up and the ink has not ' +
        'changed for `quiet` seconds. Or when the time is up.',
    ),
  quiet: z
    .number()
    .int()
    .min(1)
    .max(MAX_QUIET_S)
    .default(QUIET_S)
    .describe(
      `With wait: how many seconds without drawing count as "the person has stopped", 1 to ${MAX_QUIET_S}. ` +
        `Default ${QUIET_S}. Raise it for a person who pauses between a shape and the word they write next to it.`,
    ),
});

export const getImageInput = z.strictObject({
  mark: markId.optional().describe('A mark id from the last brief. Without it, the whole visible page.'),
  kind: z
    .enum(['view-annotated', 'ink-crop', 'page-crop'])
    .optional()
    .describe(
      'view-annotated: the visible page with numbered marks. page-crop: the page round one mark (the ' +
        'default with a mark). ink-crop: the ink of one mark alone on white, to read handwriting.',
    ),
});

export const resolveInput = z.strictObject({
  ids: z
    .array(markId)
    .min(1)
    .max(200)
    .describe('Ids of the marks you handled, from the last brief, such as ["m1", "m2"].'),
});

export const statusInput = z.strictObject({});

export type OpenPageInput = z.output<typeof openPageInput>;
export type GetBriefInput = z.output<typeof getBriefInput>;
export type GetImageInput = z.output<typeof getImageInput>;
export type ResolveInput = z.output<typeof resolveInput>;

/** Rules for get_ink_image that the schema cannot say. Returns the reason the input is refused, or null. */
export function checkImageInput(input: GetImageInput): string | null {
  if (!input.mark && (input.kind === 'ink-crop' || input.kind === 'page-crop')) {
    return `kind "${input.kind}" needs a mark id.`;
  }
  return null;
}
