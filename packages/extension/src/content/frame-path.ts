import type { ElementPath } from 'pageink-core/types';

/** Structural address of an element in its document: id, a CSS path and an XPath. */
export function pathOf(el: Element): ElementPath {
  const css: string[] = [];
  const xp: string[] = [];
  let cur: Element | null = el;
  while (cur && cur.nodeType === 1) {
    const tag = cur.localName;
    let n = 1;
    for (let s = cur.previousElementSibling; s; s = s.previousElementSibling) if (s.localName === tag) n++;
    css.unshift(`${tag}:nth-of-type(${n})`);
    xp.unshift(`${tag}[${n}]`);
    cur = cur.parentElement;
  }
  const out: ElementPath = { css: css.join(' > '), xpath: `/${xp.join('/')}` };
  if (el.id) out.id = el.id;
  return out;
}

/**
 * Runs in a frame through scripting.executeScript, so it holds everything it needs: the path of
 * this document's frame element whose frame id is `id`, or null. Only a browser that can name a
 * frame element (runtime.getFrameId: Firefox, and Safari where it has it) finds one.
 */
export function framePathIn(id: number): ElementPath | null {
  const g = globalThis as { browser?: typeof chrome; chrome?: typeof chrome };
  const rt = (g.browser ?? g.chrome)?.runtime as { getFrameId?: (el: Element) => number } | undefined;
  if (!rt?.getFrameId) return null;
  for (const el of document.querySelectorAll('iframe,frame')) {
    if (rt.getFrameId(el) !== id) continue;
    const css: string[] = [];
    const xp: string[] = [];
    for (let cur: Element | null = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
      const tag = cur.localName;
      let n = 1;
      for (let s = cur.previousElementSibling; s; s = s.previousElementSibling) if (s.localName === tag) n++;
      css.unshift(`${tag}:nth-of-type(${n})`);
      xp.unshift(`${tag}[${n}]`);
    }
    const out: ElementPath = { css: css.join(' > '), xpath: `/${xp.join('/')}` };
    if (el.id) out.id = el.id;
    return out;
  }
  return null;
}
