import type { ToMarkdown } from '../types';
import { addresses } from './identity';
import { notesMarkdown } from './md';
import { showsInk } from './patch';

export const toMarkdown: ToMarkdown = (records) => notesMarkdown(records, addresses, showsInk);
