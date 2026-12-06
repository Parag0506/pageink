import { NAME } from '../brand';
import { addSheet, rootOf } from '../css';
import { ERASER_DEFAULT, ERASER_SIZES } from '../eraser';
import type { CreateUi, InkColor, InkState, StrokeTool, Tool, TrayItem, Ui, UiHost } from '../types';
import { iconNode } from './icons';
import { coloursOf, ERASER_MODES, eraserSample, type OptTool, SIZES, sizeSample, TOOL_NAME } from './options';
import { createRoom } from './room';
import { CSS } from './style';
import { inkThumb } from './thumb';

/** The end of every tip that says fingers scroll with Draw on. The bar keeps such a tip up. */
export const OFFER = 'Tap the finger on the bar to write with one.';

export type Edge = 'bottom' | 'top' | 'left' | 'right';
const EDGES: Edge[] = ['bottom', 'left', 'top', 'right'];

// The chosen edge lasts for this page session only. Nothing is stored.
let sessionEdge: Edge | undefined;

/** Forget the remembered edge. For tests. */
export const resetUiSession = (): void => {
  sessionEdge = undefined;
};

type Action = (byKey: boolean) => void;

const SHORTCUTS: Record<string, Tool> = { p: 'pen', h: 'hi', e: 'eraser', l: 'lasso' };
const isHi = (c: InkColor) => c.startsWith('hi');
/** The tool whose colour and width a tool uses: the eraser and the lasso keep the pen's. */
const inkOf = (t: Tool): StrokeTool => (t === 'hi' ? 'hi' : 'pen');
const INK_TOOLS: StrokeTool[] = ['pen', 'hi'];
/** The tools with options to open: a second press on the one in use. */
const OPT_TOOLS: OptTool[] = ['pen', 'hi', 'eraser'];

function setA(el: Element, name: string, v: string | null): void {
  if (v === null) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  } else if (el.getAttribute(name) !== v) el.setAttribute(name, v);
}

function editable(n: EventTarget | null | undefined): boolean {
  if (!(n instanceof Element)) return false;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(n.tagName)) return true;
  return n instanceof HTMLElement && n.isContentEditable;
}

function deepActive(doc: Document): Element | null {
  let a = doc.activeElement;
  while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
  return a;
}

/**
 * Bottom centre on coarse pointers, where the thumb reaches and the reading
 * column is untouched. Right edge on fine pointers, beside the scrollbar and
 * clear of text that usually runs left to right.
 */
const defaultEdge = (win: Window): Edge =>
  win.matchMedia?.('(pointer: coarse)').matches ? 'bottom' : 'right';

export const createUi: CreateUi = (host: UiHost): Ui => {
  const doc = host.mount.ownerDocument;
  const win = doc.defaultView ?? window;
  const actions = new Map<Element, Action>();
  let edge: Edge = sessionEdge ?? defaultEdge(win);

  const mk = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls = '',
    text = '',
  ): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  };
  const btn = (
    label: string,
    title: string,
    ic: string,
    act: Action,
    cls = '',
    text = '',
  ): HTMLButtonElement => {
    const b = mk('button', cls);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.title = title;
    if (ic) b.append(iconNode(doc, ic));
    if (text) b.append(mk('span', '', text));
    actions.set(b, act);
    return b;
  };

  const root = mk('div', 'iu');
  root.setAttribute('data-edge', edge);

  // Bar
  const bar = mk('div', 'bar');
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', `${NAME} tools`);
  const grip = btn('Move the bar', 'Drag to another edge', 'grip', () => moveTo(nextEdge()), 'grip');
  const drawB = btn('Draw', 'Draw (Esc to stop)', 'draw', () => host.cmd.setDraw(!host.state().draw), 'draw');
  // On a touch screen: one tap lets one finger write with Draw on, and one more lets fingers scroll.
  // Pressed while one finger writes. A pen, a mouse and a trackpad write with Draw on either way.
  const fgB = btn('One finger writes', '', 'finger', () =>
    host.cmd.setTouchDraw?.(host.state().fingers ? 'auto' : 'finger'),
  );
  fgB.hidden = true;
  fgB.tabIndex = -1;
  // The pen, the marker and the eraser. The pen and the marker show the colour they write in, and
  // pressing the tool in use again opens its options in a dialog by the bar: colour and size, or for
  // the eraser what it takes and how far it reaches.
  const opt = mk('div', 'pop opt');
  opt.setAttribute('role', 'dialog');
  opt.id = 'iu-opt';
  opt.hidden = true;
  const toolKeys: Record<OptTool, string> = { pen: 'P', hi: 'H', eraser: 'E' };
  const tools = {} as Record<OptTool, { b: HTMLButtonElement; sw?: HTMLElement }>;
  for (const t of OPT_TOOLS) {
    const name = TOOL_NAME[t];
    const more = t === 'eraser' ? 'mode and size' : 'colour and size';
    const b = btn(name, `${name} (${toolKeys[t]}). Press again for ${more}`, t, (k) => toolAct(t, k));
    const sw = t === 'eraser' ? undefined : mk('span', 'hib');
    if (sw) b.append(sw);
    b.setAttribute('aria-haspopup', 'dialog');
    b.setAttribute('aria-controls', opt.id);
    tools[t] = { b, sw };
  }
  const erB = tools.eraser.b;
  const laB = btn('Lasso', 'Lasso to move, split or join (L)', 'lasso', () => pickTool('lasso'));
  const undoB = btn('Undo', 'Undo (Ctrl Z)', 'undo', () => host.cmd.undo());
  const redoB = btn('Redo', 'Redo (Ctrl Shift Z)', 'redo', () => host.cmd.redo());
  const trayB = btn('Moved notes', 'Moved notes', 'tray', (k) => toggleTray(k));
  const cnt = mk('span', 'cnt');
  cnt.setAttribute('aria-hidden', 'true');
  trayB.append(cnt);
  trayB.setAttribute('aria-haspopup', 'dialog');
  const moreB = btn('More', 'More', 'more', (k) => (menuOpen ? closeMenu(false) : openMenu(k)));
  moreB.setAttribute('aria-haspopup', 'menu');
  const sep = () => {
    const s = mk('span', 'sep');
    s.setAttribute('aria-hidden', 'true');
    return s;
  };
  // A quiet mark for a problem such as a failed save. The text is in its label and tooltip.
  const wn = mk('span', 'wn', '!');
  wn.setAttribute('role', 'status');
  wn.hidden = true;
  bar.append(
    grip,
    drawB,
    sep(),
    tools.pen.b,
    tools.hi.b,
    erB,
    laB,
    fgB,
    sep(),
    undoB,
    redoB,
    sep(),
    trayB,
    moreB,
    wn,
  );
  const toolBtns: [HTMLButtonElement, (s: InkState) => boolean][] = [
    [tools.pen.b, (s) => s.tool === 'pen'],
    [tools.hi.b, (s) => s.tool === 'hi'],
    [erB, (s) => s.tool === 'eraser'],
    [laB, (s) => s.tool === 'lasso'],
  ];

  // More menu, with a confirm step for clearing the page.
  const menu = mk('div', 'pop menu');
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'More');
  menu.id = 'iu-menu';
  moreB.setAttribute('aria-controls', menu.id);
  const run = (f: () => unknown) => () => {
    closeMenu(true);
    void Promise.resolve()
      .then(f)
      .catch(() => {});
  };
  const mItem = (text: string, ic: string, act: Action, cls = '') => {
    const b = btn(text, text, ic, act, cls, text);
    b.setAttribute('role', 'menuitem');
    b.tabIndex = -1;
    return b;
  };
  const clearB = mItem('Clear page', 'trash', () => confirmClear(true), 'bad');
  // The agent link, in the agent build only: a chip on the bar that says whether it is on and
  // since when, and opens this menu, whose first items turn it off or on and start it fresh.
  const ag = host.agent;
  const agSt = mk('p', 'warn');
  const agFresh = mItem(
    'Start fresh',
    'agent',
    run(() => ag?.fresh?.()),
  );
  const agOn = mItem(
    'Turn agent link off',
    'power',
    run(() => (ag?.off ? ag.start?.() : ag?.stop?.())),
  );
  const agB = btn('', '', 'agent', (k) => (menuOpen ? closeMenu(false) : openMenu(k)), 'ag');
  agB.append(mk('i', 'dot'));
  agB.setAttribute('aria-haspopup', 'menu');
  const main = [
    mItem(
      'Save as image',
      'image',
      run(() => host.cmd.exportImage()),
    ),
    mItem(
      'Save notes as Markdown',
      'doc',
      run(() => host.cmd.exportMarkdown()),
    ),
    mItem(
      'Copy for chat',
      'chat',
      run(() => host.cmd.copyForChat()),
    ),
    mItem(
      'Copy for agent',
      'agent',
      run(() => host.cmd.copyForAgent()),
    ),
    mItem(
      'Print',
      'print',
      run(() => host.cmd.print()),
    ),
    clearB,
  ];
  const siteB = mItem(
    'Turn ink off for this site',
    'power',
    run(() => host.cmd.setSiteOff(!host.state().off)),
  );
  // A host page that owns the on and off choice leaves this entry out.
  if (!host.hideSiteOff) main.push(siteB);
  if (ag) {
    main.unshift(agFresh, agOn);
    menu.append(agSt);
    bar.insertBefore(agB, moreB);
  }
  const warn = mk('p', 'warn', 'Remove all ink on this page? This cannot be undone.');
  warn.id = 'iu-warn';
  const yes = mItem(
    'Remove',
    'trash',
    run(() => host.cmd.clearPage()),
    'bad',
  );
  yes.setAttribute('aria-describedby', warn.id);
  const no = mItem('Cancel', 'close', () => confirmClear(false));
  const ask = [warn, yes, no];
  menu.append(...main, ...ask);
  menu.hidden = true;
  bar.append(menu, opt);

  // Selection actions
  const sel = mk('div', 'pop sel');
  sel.setAttribute('role', 'toolbar');
  sel.setAttribute('aria-label', 'Selection');
  sel.append(
    btn('Join', 'Join into one note', 'join', () => host.cmd.joinSelected(), '', 'Join'),
    btn('Split', 'Split into a new note', 'split', () => host.cmd.splitSelected(), '', 'Split'),
    btn(
      'Delete',
      'Delete selected ink',
      'trash',
      () => host.cmd.deleteNotes([...host.state().selected]),
      '',
      'Delete',
    ),
    btn('Done', 'Clear the selection', 'done', () => host.cmd.clearSelection(), '', 'Done'),
  );
  sel.hidden = true;
  bar.append(sel);

  // A one-line note beside the bar: a problem, or a hint until the reader does anything, a stroke
  // included. It takes no pointer events, so a pen that lands on it writes on the page under it.
  // A quiet second line says when nothing is saved, in a private window.
  const note = mk('div', 'pop note');
  const noteMsg = mk('p', 'msg');
  noteMsg.setAttribute('role', 'status');
  const notePv = mk('p', 'pv', 'Not saved in private windows');
  note.append(noteMsg, notePv);
  note.hidden = true;
  bar.append(note);

  // Handle shown while the bar is hidden.
  const hdl = btn('Show ink tools', 'Show ink tools', '', () => wake(), 'hdl');
  hdl.append(mk('i'));

  // Tray panel
  const tray = mk('div', 'tray');
  tray.setAttribute('role', 'dialog');
  tray.setAttribute('aria-label', 'Moved notes');
  tray.id = 'iu-tray';
  trayB.setAttribute('aria-controls', tray.id);
  const hd = mk('div', 'hd');
  const trayClose = btn('Close', 'Close', 'close', () => closeTray(true));
  hd.append(mk('h2', '', 'Moved notes'), trayClose);
  const list = mk('ul');
  const empty = mk('p', 'empty', 'No moved notes.');
  // Notes held while the browser shows a translation: listed apart, under a quiet line.
  const heldHd = mk('p', 'sub', 'Hidden while the page is translated');
  const heldList = mk('ul', 'held');
  heldHd.hidden = heldList.hidden = true;
  tray.append(hd, list, heldHd, heldList, empty);
  tray.hidden = true;

  // Placing banner
  const ban = mk('div', 'ban');
  ban.setAttribute('role', 'status');
  ban.append(
    mk('span', '', 'Tap where this note belongs'),
    btn('Cancel', 'Cancel', '', () => host.cmd.place(null), 'pri', 'Cancel'),
  );
  ban.hidden = true;

  root.append(bar, hdl, tray, ban);
  host.mount.append(root);
  // An adopted sheet, so the bar is styled under a strict style-src too.
  const sheet = addSheet(rootOf(host.mount), CSS, host.mount);

  // ---------------------------------------------------------------------------
  // Bar behaviour

  // A tool writes in a colour of its own family. Each tool keeps the colour it had, so this only
  // puts right a colour that came from the other family.
  function pickTool(t: Tool): void {
    host.cmd.setTool(t);
    const c = host.state().color;
    if (t === 'hi' ? !isHi(c) : t === 'pen' && isHi(c)) host.cmd.setColor(t === 'hi' ? 'hi-1' : 'ink-1');
  }

  // The tool in use opens or closes its options. Any other tool is picked.
  const toolAct = (t: OptTool, byKey: boolean): void => {
    if (host.state().tool !== t) pickTool(t);
    else if (optTool === t) closeOpt(false);
    else openOpt(t, byKey);
  };

  function nextEdge(): Edge {
    return EDGES[(EDGES.indexOf(edge) + 1) % EDGES.length] as Edge;
  }

  function moveTo(e: Edge): void {
    edge = e;
    sessionEdge = e;
    setA(root, 'data-edge', e);
    setA(bar, 'aria-orientation', e === 'left' || e === 'right' ? 'vertical' : 'horizontal');
    wake();
    fitRoom();
    if (optTool) fitOpt();
  }

  // Roving focus inside the toolbar: one tab stop, arrows move between buttons.
  const barBtns = () =>
    [...bar.children].filter((c): c is HTMLButtonElement => c instanceof HTMLButtonElement && !c.hidden);
  let rove: HTMLButtonElement = drawB;
  function setRove(b: HTMLButtonElement): void {
    rove = b;
    for (const c of barBtns()) c.tabIndex = c === b ? 0 : -1;
  }

  let dead = false;
  let menuOpen = false;
  let trayOpen = false;
  let optTool: OptTool | undefined;
  let hidden = false;
  let hover = false;
  let dragging = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  // A bar shown at the bottom edge covers the end of the page, so the page gets room to scroll on.
  const room = createRoom(host.mount, bar);
  const fitRoom = (): void => room.set(edge === 'bottom' && !hidden);

  function confirmClear(on: boolean): void {
    agSt.hidden = on || !ag;
    for (const m of main) m.hidden = on;
    for (const m of ask) m.hidden = !on;
    (on ? no : clearB).focus();
  }

  function openMenu(byKey: boolean): void {
    closeTray(false);
    closeOpt(false);
    menuOpen = true;
    menu.hidden = false;
    agSt.hidden = !ag;
    for (const m of main) m.hidden = false;
    for (const m of ask) m.hidden = true;
    setA(moreB, 'aria-expanded', 'true');
    // Focus moves into the menu only for keyboard users, so a tap never takes
    // focus away from the page.
    if (byKey) (main[0] as HTMLButtonElement).focus();
    wake();
  }

  function closeMenu(refocus: boolean): void {
    if (!menuOpen) return;
    const had = menu.contains(activeIn());
    menuOpen = false;
    menu.hidden = true;
    setA(moreB, 'aria-expanded', 'false');
    if (refocus && had) moreB.focus();
    arm();
  }

  function activeIn(): Element | null {
    const r = root.getRootNode() as Document | ShadowRoot;
    return r.activeElement;
  }

  function toggleTray(byKey: boolean): void {
    if (trayOpen) closeTray(false);
    else openTray(byKey);
  }

  function openTray(byKey = false, focusId?: string): void {
    closeMenu(false);
    closeOpt(false);
    trayOpen = true;
    tray.hidden = false;
    setA(trayB, 'aria-expanded', 'true');
    fillTray();
    const r = focusId ? rows.get(focusId) : undefined;
    for (const x of rows.values()) x.li.toggleAttribute('data-on', x === r);
    if (r) {
      r.li.scrollIntoView?.({ block: 'nearest' });
      // Keyboard readers land on the note's first action. A tap leaves focus alone.
      if (byKey) r.li.querySelector('button')?.focus();
    } else if (byKey) trayClose.focus();
    wake();
  }

  function closeTray(refocus: boolean): void {
    if (!trayOpen) return;
    const had = tray.contains(activeIn());
    trayOpen = false;
    tray.hidden = true;
    setA(trayB, 'aria-expanded', 'false');
    if (had && refocus) (host.state().tray ? trayB : moreB).focus();
    trayB.hidden = host.state().tray === 0 && !host.state().held;
    arm();
  }

  // ---------------------------------------------------------------------------
  // Options of a tool. Each radio is rebuilt when the dialog opens and checked from the state.

  const checks = new Map<HTMLButtonElement, (s: InkState) => boolean>();

  function fillOpt(t: OptTool): void {
    for (const b of opt.querySelectorAll('button')) {
      actions.delete(b);
      checks.delete(b);
    }
    const group = (label: string, cls = '') => {
      const g = mk('div', `grp ${cls}`.trim());
      g.setAttribute('role', 'radiogroup');
      g.setAttribute('aria-label', label);
      return g;
    };
    const radio = (
      g: HTMLElement,
      name: string,
      cls: string,
      act: () => void,
      on: (s: InkState) => boolean,
      ...kids: Node[]
    ) => {
      const b = btn(name, name, '', act, cls);
      b.setAttribute('role', 'radio');
      b.tabIndex = -1;
      b.append(...kids);
      g.append(b);
      checks.set(b, on);
    };
    if (t === 'eraser') {
      const modes = group('Mode', 'md');
      for (const [m, name] of ERASER_MODES)
        radio(
          modes,
          name,
          'm',
          () => host.cmd.setEraser({ mode: m }),
          (s) => (s.eraserMode ?? 'partial') === m,
          mk('span', '', name),
        );
      const sizes = group('Size');
      for (const [i, r] of ERASER_SIZES.entries())
        radio(
          sizes,
          `Size ${i + 1} of ${ERASER_SIZES.length}`,
          'z',
          () => host.cmd.setEraser({ size: r }),
          (s) => (s.eraserSize ?? ERASER_DEFAULT) === r,
          eraserSample(doc, r),
        );
      opt.replaceChildren(modes, sizes);
      return;
    }
    const colours = group('Colour', t === 'hi' ? 'cs h' : 'cs');
    for (const [c, name] of coloursOf(t)) {
      const sw = mk('span', 'sw');
      sw.dataset.c = c;
      radio(
        colours,
        name,
        'c',
        () => host.cmd.setColor(c),
        (s) => s.color === c,
        sw,
      );
    }
    const sizes = group('Size');
    for (const [i, w] of SIZES[t].entries())
      radio(
        sizes,
        `Size ${i + 1} of ${SIZES[t].length}`,
        'z',
        () => host.cmd.setWidth(t, w),
        (s) => s.width === w,
        sizeSample(doc, t, w),
      );
    opt.replaceChildren(colours, sizes);
  }

  /** Check what the state says, and leave one stop for Tab in each group: the checked one, else the first. */
  function renderOpt(s: InkState): void {
    for (const [b, on] of checks) setA(b, 'aria-checked', String(on(s)));
    for (const g of opt.children) {
      const rs = [...g.children] as HTMLButtonElement[];
      const stop = rs.find((r) => r.getAttribute('aria-checked') === 'true') ?? rs[0];
      for (const r of rs) r.tabIndex = r === stop ? 0 : -1;
    }
    for (const sw of opt.querySelectorAll<HTMLElement>('.sw'))
      sw.style.background = host.cssColor(sw.dataset.c as InkColor, optTool === 'hi' ? 'hi' : 'pen');
  }

  /** Keep the dialog on the screen: it takes the room beside the bar, or above or below it, and no more. */
  function fitOpt(): void {
    const sc = screen();
    const r = bar.getBoundingClientRect();
    const side = edge === 'left' || edge === 'right';
    const room = side ? (edge === 'left' ? sc.r - r.right : r.left - sc.l) : sc.r - sc.l;
    const high = side ? sc.b - sc.t : edge === 'bottom' ? r.top - sc.t : sc.b - r.bottom;
    // 8 px of gap to the bar and 8 px to the edge of the screen, or 8 and 8 to the screen's two edges.
    opt.style.maxWidth = `${Math.max(0, room - (side ? 24 : 16)) * sc.k}px`;
    opt.style.maxHeight = `${Math.max(0, high - (side ? 16 : 24)) * sc.k}px`;
  }

  function openOpt(t: OptTool, byKey: boolean): void {
    closeMenu(false);
    closeTray(false);
    optTool = t;
    fillOpt(t);
    setA(opt, 'aria-label', `${TOOL_NAME[t]} options`);
    // Checked before it shows, so no option fades in to its checked look.
    renderOpt(host.state());
    opt.hidden = false;
    setA(tools[t].b, 'aria-expanded', 'true');
    fitOpt();
    // Focus moves into the dialog only for keyboard users, so a tap never takes it from the page.
    if (byKey) (opt.querySelector('[role=radio][tabindex="0"]') as HTMLElement | null)?.focus();
    wake();
  }

  function closeOpt(refocus: boolean): void {
    if (!optTool) return;
    const b = tools[optTool].b;
    const had = opt.contains(activeIn());
    optTool = undefined;
    opt.hidden = true;
    setA(b, 'aria-expanded', 'false');
    if (refocus && had) b.focus();
    arm();
  }

  /** Whether an event is on this element. Events from our closed root are aimed at its host. */
  function within(e: Event, el: Element): boolean {
    const t = e.target;
    if (t instanceof Node && el.contains(t)) return true;
    const sr = rootOf(host.mount);
    if (!('host' in sr) || t !== sr.host) return false;
    const at = sr.elementFromPoint((e as MouseEvent).clientX, (e as MouseEvent).clientY);
    return !!at && el.contains(at);
  }

  // A press anywhere but the dialog and its own tool button closes it. The press goes on to the page,
  // so a stroke that starts there is written.
  const onOutside = (e: Event): void => {
    if (!optTool || !real(e) || within(e, opt) || within(e, tools[optTool].b)) return;
    closeOpt(false);
  };

  // ---------------------------------------------------------------------------
  // Auto hide

  function canHide(): boolean {
    const s = host.state();
    const focusIn = root.contains(activeIn());
    return (
      !s.draw &&
      !s.placing &&
      s.selected.length === 0 &&
      !menuOpen &&
      !trayOpen &&
      !optTool &&
      !hover &&
      !dragging &&
      !focusIn
    );
  }

  function setHidden(h: boolean): void {
    if (h === hidden) return;
    hidden = h;
    root.classList.toggle('hid', h);
    setA(hdl, 'aria-hidden', h ? null : 'true');
    hdl.tabIndex = h ? 0 : -1;
    fitRoom();
  }

  // One timer, restarted by activity. Nothing polls: if the bar cannot hide
  // when the timer fires, the next change that allows it calls arm() again.
  function arm(): void {
    if (dead) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const ms = host.barHideMs;
    if (!(ms > 0) || !Number.isFinite(ms)) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (canHide()) setHidden(true);
    }, ms);
  }

  function wake(): void {
    setHidden(false);
    arm();
  }

  // ---------------------------------------------------------------------------
  // Tray content

  const rows = new Map<string, { li: HTMLLIElement; meta: HTMLElement; item: TrayItem }>();
  const where = (y: number) => (y < 0.33 ? 'near the top' : y < 0.67 ? 'near the middle' : 'near the end');

  function row(it: TrayItem): HTMLLIElement {
    const li = mk('li');
    const pic = mk('div', 'pic');
    pic.setAttribute('role', 'img');
    pic.setAttribute('aria-label', 'Picture of the note');
    if (it.thumb && /^data:image\//i.test(it.thumb)) {
      // Only inline data images. A remote address would be a network read.
      const img = mk('img');
      img.alt = '';
      img.src = it.thumb;
      pic.append(img);
    }
    pic.append(inkThumb(doc, it.note, host.cssColor));
    const body = mk('div');
    const q = mk('p', 'q', it.quote ? `“${it.quote}”` : 'No saved words.');
    const meta = mk('p', 'meta');
    body.append(q, meta);
    if (it.link) {
      const safe = /^https?:\/\//i.test(it.link);
      const a = mk(safe ? 'a' : 'span', 'lnk', it.link);
      if (a instanceof HTMLAnchorElement) {
        a.href = it.link;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
      body.append(a);
    }
    const acts = mk('div', 'acts');
    const id = it.note.id;
    acts.append(
      btn('Place this note', 'Place this note', '', () => startPlace(id), 'pri', 'Place'),
      btn('Delete this note', 'Delete this note', '', () => host.cmd.deleteNotes([id]), '', 'Delete'),
    );
    body.append(acts);
    li.append(pic, body);
    rows.set(id, { li, meta, item: it });
    return li;
  }

  function fillTray(): void {
    const all = host.tray();
    const seen = new Set<string>();
    const put = (items: TrayItem[], into: HTMLUListElement) =>
      items.forEach((it, i) => {
        const id = it.note.id;
        seen.add(id);
        let r = rows.get(id);
        if (r && r.item.note !== it.note) {
          dropRow(id);
          r = undefined;
        }
        const li = r?.li ?? row(it);
        const meta = rows.get(id)?.meta as HTMLElement;
        const state =
          it.state === 'waiting'
            ? 'Waiting for the page'
            : it.state === 'translated'
              ? 'Back with the original'
              : 'Passage not found';
        const text = `${state}, ${where(it.relY)}.`;
        if (meta.textContent !== text) meta.textContent = text;
        if (into.children[i] !== li) into.insertBefore(li, into.children[i] ?? null);
      });
    const held = all.filter((it) => it.state === 'translated');
    put(
      all.filter((it) => it.state !== 'translated'),
      list,
    );
    put(held, heldList);
    for (const id of [...rows.keys()]) if (!seen.has(id)) dropRow(id);
    heldHd.hidden = heldList.hidden = held.length === 0;
    empty.hidden = all.length > 0;
  }

  function dropRow(id: string): void {
    const r = rows.get(id);
    if (!r) return;
    // A row that goes with focus in it, such as after Delete from the keyboard, leaves focus in the tray.
    if (r.li.contains(activeIn())) trayClose.focus();
    for (const b of r.li.querySelectorAll('button')) actions.delete(b);
    r.li.remove();
    rows.delete(id);
  }

  function startPlace(id: string): void {
    // From the keyboard, focus goes back to the tray button rather than to the page.
    closeTray(true);
    host.cmd.place(id);
  }

  // ---------------------------------------------------------------------------
  // Render from state. Attributes only; nodes are built once above.

  let prev: InkState | undefined;
  let swTheme = '';
  let swKey = '';
  // The colour each tool writes in. The state has the one in use, so the others are kept from before.
  const kept: Record<StrokeTool, InkColor> = { pen: 'ink-1', hi: 'hi-1' };

  // The bar and tray follow the ink's theme unless the host gives them their own.
  const schemeMq = host.uiTheme === 'auto' ? win.matchMedia?.('(prefers-color-scheme: dark)') : undefined;
  const barTheme = (s: InkState): string =>
    host.uiTheme === 'light' || host.uiTheme === 'dark'
      ? host.uiTheme
      : schemeMq
        ? schemeMq.matches
          ? 'dark'
          : 'light'
        : s.theme;

  function render(s: InkState): void {
    setA(root, 'data-theme', barTheme(s));
    kept[inkOf(s.tool)] = s.color;
    const key = `${s.theme} ${INK_TOOLS.map((t) => kept[t]).join(' ')}`;
    if (swKey !== key) {
      swKey = key;
      for (const t of INK_TOOLS)
        if (tools[t].sw)
          (tools[t].sw as HTMLElement).style.background = host.cssColor(kept[t], t === 'hi' ? 'hi' : 'pen');
    }
    if (swTheme !== s.theme) {
      swTheme = s.theme;
      // Thumbnails carry theme colours, so they are rebuilt.
      for (const id of [...rows.keys()]) dropRow(id);
      if (trayOpen && prev) fillTray();
    }
    setA(drawB, 'aria-pressed', String(s.draw));
    // On a touch screen the Draw button says what fingers do, and so does the tip as it turns on.
    if (s.touch)
      drawB.title = s.fingers
        ? 'Draw: one finger writes (Esc to stop)'
        : 'Draw: fingers scroll (Esc to stop)';
    setA(drawB, 'data-fingers', s.touch && s.draw && s.fingers ? '' : null);
    fgB.hidden = !s.touch;
    setA(fgB, 'aria-pressed', String(!!s.fingers));
    fgB.title = s.fingers
      ? 'One finger writes. Tap so fingers scroll'
      : 'Fingers scroll. Tap so one finger writes';
    for (const [b, on] of toolBtns) setA(b, 'aria-pressed', String(on(s)));
    setA(undoB, 'aria-disabled', String(!s.canUndo));
    setA(redoB, 'aria-disabled', String(!s.canRedo));
    const n = s.tray;
    trayB.hidden = n === 0 && !s.held && !trayOpen;
    if (trayB.hidden && rove === trayB) setRove(drawB);
    const ct = n > 99 ? '99+' : String(n);
    if (cnt.textContent !== ct) cnt.textContent = ct;
    cnt.hidden = n === 0;
    setA(trayB, 'aria-label', n ? `Moved notes, ${n}` : 'Moved notes');
    const site = s.off ? 'Turn ink on for this site' : 'Turn ink off for this site';
    setA(siteB, 'aria-label', site);
    setA(siteB, 'title', site);
    const st = siteB.lastElementChild as HTMLElement;
    if (st.textContent !== site) st.textContent = site;
    sel.hidden = s.selected.length === 0;
    if (ag) {
      const t = new Date(ag.since);
      const hm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
      const on = ag.off ? 'Agent link off' : `Agent link on since ${hm}`;
      setA(agB, 'aria-label', on);
      setA(agB, 'title', on);
      setA(agB, 'data-off', ag.off ? '' : null);
      agSt.textContent = ag.off
        ? `${on}. Your agent cannot read ink on this page.`
        : `${on}. Your agent reads only marks made on this page since then.`;
      const turn = ag.off ? 'Turn agent link on' : 'Turn agent link off';
      setA(agOn, 'aria-label', turn);
      setA(agOn, 'title', turn);
      (agOn.lastElementChild as HTMLElement).textContent = turn;
    }
    ban.hidden = !s.placing;
    wn.hidden = !s.warn;
    setA(wn, 'aria-label', s.warn ?? null);
    setA(wn, 'title', s.warn ?? null);
    if (s.warn && s.warn !== prev?.warn) wake();
    // A tip the state has let go of may come back later, such as the same "Copied" line twice.
    if (!s.tip) tipGone = undefined;
    const tip = s.tip && s.tip !== tipGone ? s.tip : undefined;
    const line = s.warn ?? tip;
    if (noteMsg.textContent !== (line ?? '')) noteMsg.textContent = line ?? '';
    noteMsg.hidden = !line;
    notePv.hidden = !s.memoryOnly;
    note.hidden = !line && !s.memoryOnly;
    if (tip && tip !== prev?.tip) wake();
    if (s.placing && trayOpen) closeTray(false);
    if (optTool) {
      if (s.tool !== optTool) closeOpt(false);
      else renderOpt(s);
    }
    // Rows are reused, so a refill is cheap. It also picks up waiting notes that are now missing.
    if (trayOpen) fillTray();

    // Showing the bar never moves focus.
    const busy = s.draw || !!s.placing || s.selected.length > 0;
    const was = prev ? prev.draw || !!prev.placing || prev.selected.length > 0 : false;
    if (busy) setHidden(false);
    if (!prev || busy !== was) arm();
    prev = s;
  }

  // ---------------------------------------------------------------------------
  // Input

  /** Set while an event from the host's front listener is handled: the element under it in our root. */
  let frontAt: Element | null = null;
  const btnOf = (e: Event) => {
    const t = frontAt ?? e.target;
    return t instanceof Element ? t.closest('button') : null;
  };
  let down: HTMLButtonElement | null = null;
  let downAt = { x: 0, y: 0 };
  let eatClick: HTMLButtonElement | null = null;
  let eatUntil = 0;

  /** The hint shown now is gone for good once the reader does anything with the bar. */
  let tipGone: string | undefined;
  function dropTip(): void {
    const t = host.state().tip;
    // The tip that says fingers scroll stays until a pen or a mouse writes, the finger is tapped or Draw goes off.
    if (!t || t === tipGone || t.endsWith(OFFER)) return;
    tipGone = t;
    render(host.state());
  }

  function activate(b: HTMLButtonElement, byKey: boolean): void {
    const a = actions.get(b);
    if (!a || b.getAttribute('aria-disabled') === 'true') return;
    dropTip();
    a(byKey);
  }

  const onDown = (e: PointerEvent) => {
    const b = btnOf(e);
    down = b && e.pointerType !== 'mouse' ? b : null;
    downAt = { x: e.clientX, y: e.clientY };
    if (b && b !== hdl) wake();
  };
  // Pen and touch act on pointerup so a tap never waits for a click.
  const onUp = (e: PointerEvent) => {
    const b = btnOf(e);
    // A finger that moved was scrolling the list, not tapping.
    const still = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 10;
    if (b && b === down && still && b !== grip && e.pointerType !== 'mouse') {
      eatClick = b;
      eatUntil = performance.now() + 700;
      activate(b, false);
    }
    down = null;
  };
  const onClick = (e: MouseEvent) => {
    const b = btnOf(e);
    if (!b || !root.contains(b)) return;
    if (b === eatClick && performance.now() < eatUntil) {
      eatClick = null;
      return;
    }
    if (b === grip && dragMoved) {
      dragMoved = false;
      return;
    }
    activate(b, e.detail === 0);
  };
  // Pressing a button with a mouse must not take focus from the page.
  const onMouseDown = (e: MouseEvent) => {
    if (btnOf(e)) e.preventDefault();
  };

  let handled: Event | undefined;
  const onRootKey = (e: KeyboardEvent) => {
    const t = e.target as Element;
    if (e.key === 'Escape') {
      handled = e;
      closeTop(true);
      return;
    }
    if (menu.contains(t)) {
      const items = [...menu.querySelectorAll('button')].filter((b) => !b.hidden);
      const i = items.indexOf(t as HTMLButtonElement);
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (step) {
        e.preventDefault();
        items[(i + step + items.length) % items.length]?.focus();
      } else if (e.key === 'Tab') {
        closeMenu(true);
      }
      handled = e;
      return;
    }
    if (opt.contains(t) && t instanceof HTMLButtonElement) {
      // Arrows move through a group and choose as they go, like any radio group.
      const rs = [...(t.parentElement?.children ?? [])];
      const i = rs.indexOf(t);
      const n = rs.length;
      const j =
        e.key === 'ArrowRight' || e.key === 'ArrowDown'
          ? (i + 1) % n
          : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
            ? (i - 1 + n) % n
            : e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? n - 1
                : -1;
      if (j >= 0 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const r = rs[j] as HTMLButtonElement;
        r.focus();
        activate(r, true);
        handled = e;
      }
      return;
    }
    if (t.parentElement === bar && t instanceof HTMLButtonElement) {
      const bs = barBtns();
      const i = bs.indexOf(t);
      let j = -1;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = (i + 1) % bs.length;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = (i - 1 + bs.length) % bs.length;
      else if (e.key === 'Home') j = 0;
      else if (e.key === 'End') j = bs.length - 1;
      if (j >= 0) {
        e.preventDefault();
        const b = bs[j] as HTMLButtonElement;
        setRove(b);
        b.focus();
        handled = e;
      }
    }
  };

  /** Escape closes the innermost thing that is open. Returns true when it did something. */
  function closeTop(fromUi: boolean): boolean {
    if (menuOpen) {
      closeMenu(true);
      return true;
    }
    if (trayOpen) {
      closeTray(true);
      return true;
    }
    if (optTool) {
      closeOpt(true);
      return true;
    }
    const s = host.state();
    if (s.placing) {
      host.cmd.place(null);
      return true;
    }
    if (s.draw) {
      host.cmd.setDraw(false);
      return true;
    }
    if (fromUi && s.selected.length) {
      host.cmd.clearSelection();
      return true;
    }
    return false;
  }

  const onDocKey = (e: KeyboardEvent) => {
    if (e === handled || e.isComposing) return;
    if (editable(e.composedPath()[0]) || editable(deepActive(doc))) return;
    if (e.key === 'Escape') {
      dropTip();
      if (closeTop(false)) e.preventDefault();
      return;
    }
    const s = host.state();
    if (!s.draw) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && !e.altKey && k === 'z') {
      e.preventDefault();
      if (e.shiftKey) {
        if (s.canRedo) host.cmd.redo();
      } else if (s.canUndo) host.cmd.undo();
      return;
    }
    if (mod || e.altKey) return;
    const t = SHORTCUTS[k];
    if (t) {
      e.preventDefault();
      pickTool(t);
    }
  };

  // Drag the grip to another edge. The bar follows the pointer and never leaves the screen:
  // `lim` is how far it can go each way from where the drag began.
  let dragMoved = false;
  let start = { x: 0, y: 0 };
  let lim = { l: 0, r: 0, t: 0, b: 0 };
  /**
   * The screen in client coordinates, and bar px per client px. On a pinch zoomed page the layer
   * keeps the mount over the screen at its unzoomed size and scales it back (render/screen.ts).
   */
  const screen = () => {
    const m = host.mount;
    const r = m.getBoundingClientRect();
    return m.style.transform && r.width
      ? { l: r.left, t: r.top, r: r.right, b: r.bottom, k: m.offsetWidth / r.width }
      : { l: 0, t: 0, r: win.innerWidth, b: win.innerHeight, k: 1 };
  };
  let k = 1;
  const onGripDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    dragging = true;
    dragMoved = false;
    start = { x: e.clientX, y: e.clientY };
    const r = bar.getBoundingClientRect();
    const sc = screen();
    k = sc.k;
    lim = { l: sc.l - r.left, r: sc.r - r.right, t: sc.t - r.top, b: sc.b - r.bottom };
    try {
      grip.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic or already released pointers cannot be captured.
    }
  };
  const onGripMove = (e: PointerEvent) => {
    if (!dragging) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (!dragMoved && Math.hypot(dx, dy) < 6) return;
    dragMoved = true;
    bar.classList.add('drag');
    const x = Math.max(lim.l, Math.min(lim.r, dx)) * k;
    const y = Math.max(lim.t, Math.min(lim.b, dy)) * k;
    bar.style.transform = `translate(${x}px,${y}px)`;
  };
  const onGripUp = (e: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    bar.classList.remove('drag');
    bar.style.transform = '';
    // A drag the browser took over ends where the bar was. Its last point says nothing.
    if (e.type === 'pointercancel') return;
    if (!dragMoved) {
      // A tap on the grip with a pen or finger moves the bar to the next edge.
      if (e.pointerType !== 'mouse' && e.type === 'pointerup') {
        eatClick = grip;
        eatUntil = performance.now() + 700;
        moveTo(nextEdge());
      }
      return;
    }
    const sc = screen();
    const d: [Edge, number][] = [
      ['left', e.clientX - sc.l],
      ['right', sc.r - e.clientX],
      ['top', e.clientY - sc.t],
      ['bottom', sc.b - e.clientY],
    ];
    d.sort((a, b) => a[1] - b[1]);
    moveTo((d[0] as [Edge, number])[0]);
  };

  const onEnter = () => {
    hover = true;
    setHidden(false);
    if (timer !== undefined) clearTimeout(timer);
  };
  const onLeave = () => {
    hover = false;
    arm();
  };

  // Only input the browser made counts. A page script can make a click or a key press,
  // never a trusted one, so it cannot press our buttons or undo the reader's ink.
  const real = host.real ?? ((e: Event) => e.isTrusted);
  const gate =
    (fn: EventListener): EventListener =>
    (e) => {
      if (real(e)) fn(e);
    };

  // Each event is handled once, from the front or from our own listeners.
  const doneEvents = new WeakSet<Event>();
  const once =
    (fn: EventListener): EventListener =>
    (e) => {
      if (doneEvents.has(e) || !real(e)) return;
      doneEvents.add(e);
      fn(e);
    };
  /** Front events arrive at the window, aimed at the layer's host. Find our element under them. */
  const fromFront =
    (fn: EventListener) =>
    (e: Event): void => {
      if (doneEvents.has(e) || !real(e)) return;
      const sr = rootOf(host.mount);
      if (!('host' in sr) || e.target !== sr.host) return;
      const m = e as MouseEvent;
      // A click from the keyboard has no position. It is on the focused element.
      const inner =
        e.type === 'click' && m.detail === 0 ? sr.activeElement : sr.elementFromPoint(m.clientX, m.clientY);
      if (!inner || !root.contains(inner)) return;
      doneEvents.add(e);
      frontAt = inner;
      try {
        fn(e);
      } finally {
        frontAt = null;
      }
    };

  type L = [EventTarget, string, EventListener, boolean?];
  const ls: L[] = [
    [root, 'pointerdown', once(onDown as EventListener)],
    [root, 'pointerup', once(onUp as EventListener)],
    [root, 'click', once(onClick as EventListener)],
    [root, 'mousedown', gate(onMouseDown as EventListener)],
    [root, 'keydown', gate(onRootKey as EventListener)],
    [root, 'focusout', () => queueMicrotask(arm)],
    [
      bar,
      'focusin',
      ((e: FocusEvent) => {
        const t = e.target;
        if (t instanceof HTMLButtonElement && t.parentElement === bar) setRove(t);
      }) as EventListener,
    ],
    [bar, 'pointerenter', onEnter],
    [bar, 'pointerleave', onLeave],
    [hdl, 'pointerenter', onEnter],
    [hdl, 'pointerleave', onLeave],
    [tray, 'pointerenter', onEnter],
    [tray, 'pointerleave', onLeave],
    [grip, 'pointerdown', gate(onGripDown as EventListener)],
    [grip, 'pointermove', gate(onGripMove as EventListener)],
    [grip, 'pointerup', gate(onGripUp as EventListener)],
    [grip, 'pointercancel', gate(onGripUp as EventListener)],
    [doc, 'keydown', gate(onDocKey as EventListener)],
    [win, 'pointerdown', onOutside, true],
    [
      win,
      'resize',
      () => {
        if (optTool) fitOpt();
      },
    ],
  ];
  if (schemeMq) ls.push([schemeMq, 'change', () => render(host.state())]);
  // On pages that stop events at the window, the bar still gets them from the front.
  const offFront = host.front
    ? [
        host.front.on('pointerdown', onOutside),
        host.front.on('pointerdown', fromFront(onDown as EventListener)),
        host.front.on('pointerup', fromFront(onUp as EventListener)),
        host.front.on('click', fromFront(onClick as EventListener)),
      ]
    : [];
  for (const [t, n, f, c] of ls) t.addEventListener(n, f, c);

  moveTo(edge);
  setRove(drawB);
  hdl.tabIndex = -1;
  hdl.setAttribute('aria-hidden', 'true');
  setA(moreB, 'aria-expanded', 'false');
  setA(trayB, 'aria-expanded', 'false');
  for (const t of OPT_TOOLS) setA(tools[t].b, 'aria-expanded', 'false');
  render(host.state());
  const unsub = host.subscribe(render);

  return {
    wake: () => {
      if (!dead) wake();
    },
    openTray: (noteId, byKey) => {
      if (!dead) openTray(byKey ?? false, noteId);
    },
    dismiss: () => closeOpt(false),
    destroy: () => {
      if (dead) return;
      dead = true;
      unsub();
      if (timer !== undefined) clearTimeout(timer);
      for (const [t, n, f, c] of ls) t.removeEventListener(n, f, c);
      for (const f of offFront) f();
      actions.clear();
      rows.clear();
      room.destroy();
      root.remove();
      sheet.remove();
    },
  };
};
