import { createStore, memoryKV } from 'pageink-core/store';
import { expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { identity, note, record } from '../testing/records';
import { importButton, mountLibrary } from './library';

test('Import archive is the one control: the hidden file input is out of the tab order', () => {
  const el = importButton(createStore(memoryKV()), () => {});
  document.body.replaceChildren(el);
  const input = el.querySelector<HTMLInputElement>('#import-file')!;
  expect(input.tabIndex).toBe(-1);
  expect(input.getAttribute('aria-hidden')).toBe('true');
  expect(el.querySelector('#import')?.textContent).toBe('Import archive');
});

test('selecting pages for Markdown export keeps keyboard focus on the checkbox', async () => {
  const url = 'https://ex.test/ink';
  const store = createStore(memoryKV());
  await store.save(record(url, [note('n1')]), identity(url));
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  await mountLibrary(root, store)();

  const checkbox = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  const exportButton = root.querySelector('#export-md')!;
  checkbox.focus();
  await userEvent.keyboard(' ');
  expect(document.activeElement).toBe(checkbox);
  expect(checkbox.checked).toBe(true);
  expect(exportButton.textContent).toBe('Export Markdown (1)');

  await userEvent.keyboard(' ');
  expect(document.activeElement).toBe(checkbox);
  expect(checkbox.checked).toBe(false);
  expect(exportButton.textContent).toBe('Export Markdown');
});
