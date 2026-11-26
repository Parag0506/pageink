/**
 * "Copy for agent", after its first step. The tools start the clipboard write in the reader's
 * tap, before this chunk has loaded, because some browsers allow a clipboard write only there.
 * They hand the rest here: making the brief, its picture and its text, and the way down when
 * the browser refuses the picture or has no clipboard.
 */
import type { ViewerInternals } from '../types';
import { buildBrief } from './build';
import { briefImages } from './image';
import { briefText } from './text';

const markCount = (n: number): string => `${n} mark${n === 1 ? '' : 's'}`;

/** What "Copy for agent" tells the reader. Each is one line beside the bar. */
export const AGENT_SAY = {
  copied: (n: number) => `Copied ${markCount(n)} for your agent. Paste into a chat.`,
  textOnly: (n: number) =>
    `Copied ${markCount(n)} for your agent as text. The picture is saved as a file. Add it to the chat too.`,
  textNoPicture: (n: number) => `Copied ${markCount(n)} for your agent as text, with no picture.`,
  files: (n: number) =>
    `Could not reach the clipboard. The brief for ${markCount(n)} and its picture are saved as files.`,
  noInk: 'No ink on this page to copy.',
  failed: 'Could not copy the ink for your agent. Nothing was copied.',
} as const;

/** The brief has no marks after all. Nothing is copied. */
const NO_MARKS = new Error('no marks');

/** What the tools lend this chunk. */
export interface AgentCopyHost {
  v: ViewerInternals;
  /** The selected notes, or null for every note here. */
  ids: string[] | null;
  toPng(b: Blob): Promise<Blob>;
  /** The visible page with its ink, for when the brief has no view picture. */
  viewImage(): Promise<Blob>;
  saveFile(name: string, data: Blob): Promise<void>;
  /** File names start with this: the page title, made safe. */
  base: string;
  /** Today's date, for file names. */
  stamp: string;
  /** One line beside the bar. */
  say(tip: string): void;
}

export interface AgentCopy {
  n: number;
  text: string;
  png: Blob;
}

/** The brief for the selected notes, or for every note here, as clipboard text and a PNG. */
export async function agentCopy(h: AgentCopyHost): Promise<AgentCopy> {
  const brief = await buildBrief(h.v, h.ids ? { scope: 'selected', ids: h.ids } : { scope: 'all' });
  if (!brief.marks.length) throw NO_MARKS;
  const [view] = await briefImages(h.v, brief, { ids: ['view'] });
  const png = await h.toPng(view ? view.png : await h.viewImage());
  return { n: brief.marks.length, text: briefText(brief), png };
}

/**
 * The rest of the copy, once `made` is under way and `rich` (the write of one item with the
 * picture and the text) has started or was not possible. A browser that refuses the item gets
 * the text alone, and the picture is saved as a file. A page with no clipboard gets both as files.
 */
export async function finishAgentCopy(
  h: AgentCopyHost,
  made: Promise<AgentCopy>,
  rich: Promise<void> | null,
  clip: Clipboard | undefined,
): Promise<void> {
  let m: AgentCopy;
  try {
    m = await made;
  } catch (e) {
    return h.say(e === NO_MARKS ? AGENT_SAY.noInk : AGENT_SAY.failed);
  }
  if (rich) {
    try {
      await rich;
      return h.say(AGENT_SAY.copied(m.n));
    } catch {
      // Some browsers take only one type at a time. The text goes on its own below.
    }
  }
  const pic = `${h.base}-agent-${h.stamp}.png`;
  try {
    if (!clip?.writeText) throw new Error('no clipboard');
    await clip.writeText(m.text);
  } catch {
    // No clipboard here (a page that is not secure has none), or it refused: both parts become files.
    try {
      await h.saveFile(`${h.base}-agent.md`, new Blob([m.text], { type: 'text/markdown' }));
      await h.saveFile(pic, m.png);
      return h.say(AGENT_SAY.files(m.n));
    } catch {
      return h.say(AGENT_SAY.failed);
    }
  }
  const saved = await h.saveFile(pic, m.png).then(
    () => true,
    () => false,
  );
  h.say(saved ? AGENT_SAY.textOnly(m.n) : AGENT_SAY.textNoPicture(m.n));
}
