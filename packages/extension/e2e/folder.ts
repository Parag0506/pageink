/**
 * A backup folder in a real browser. An OPFS directory stands in for the folder the reader
 * picks: it is a real FileSystemDirectoryHandle, stored in IndexedDB the same way a picked
 * handle is (adapters/folder-fs.ts). Used by sync.spec.ts and backup.spec.ts.
 */
import type { Page } from '@playwright/test';

/**
 * Connect an OPFS folder as if the reader had picked it. With `named`, the settings also
 * hold the folder's name, as after the picker, so the options page shows it.
 */
export const connect = (opt: Page, named = false) =>
  opt.evaluate(async (named) => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('PageInk Notes', { create: true });
    await new Promise<void>((ok, fail) => {
      const r = indexedDB.open('ink-folder', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('handles');
      r.onerror = () => fail(r.error);
      r.onsuccess = () => {
        const tx = r.result.transaction('handles', 'readwrite');
        tx.objectStore('handles').put(dir, 'folder');
        tx.oncomplete = () => {
          r.result.close();
          ok();
        };
        tx.onerror = () => fail(tx.error);
      };
    });
    if (!named) return;
    const cfg = ((await chrome.storage.local.get('cfg')).cfg ?? {}) as object;
    await chrome.storage.local.set({ cfg: { ...cfg, folder: dir.name } });
  }, named);

/** The names of the page files in the folder, sorted. */
export const files = (opt: Page) =>
  opt.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await (await root.getDirectoryHandle('PageInk Notes'))
      .getDirectoryHandle('pages')
      .catch(() => null);
    const out: string[] = [];
    if (dir) for await (const k of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) out.push(k);
    return out.sort();
  });

export const readFile = (opt: Page, name: string) =>
  opt.evaluate(async (n) => {
    const root = await navigator.storage.getDirectory();
    const dir = await (await root.getDirectoryHandle('PageInk Notes')).getDirectoryHandle('pages');
    return (await (await dir.getFileHandle(n)).getFile()).text();
  }, name);

/** Write a page file as another device would. */
export const writeFile = (opt: Page, name: string, text: string) =>
  opt.evaluate(
    async ([n, t]) => {
      const root = await navigator.storage.getDirectory();
      const dir = await (await root.getDirectoryHandle('PageInk Notes')).getDirectoryHandle('pages', {
        create: true,
      });
      const w = await (await dir.getFileHandle(n, { create: true })).createWritable();
      await w.write(t);
      await w.close();
    },
    [name, text] as const,
  );
