import { createStore, memoryKV } from 'pageink-core/store';
import { expect, test } from 'vitest';
import { importButton } from './library';

test('Import archive is the one control: the hidden file input is out of the tab order', () => {
  const el = importButton(createStore(memoryKV()), () => {});
  document.body.replaceChildren(el);
  const input = el.querySelector<HTMLInputElement>('#import-file')!;
  expect(input.tabIndex).toBe(-1);
  expect(input.getAttribute('aria-hidden')).toBe('true');
  expect(el.querySelector('#import')?.textContent).toBe('Import archive');
});
