export { describe, describeRange } from './describe';
export { type FramePlace, pickFrames } from './frames';
export { pageIdentity } from './identity';
export { liveStep, mask, type OnLive, useLive } from './live';
export { recognizeTextMark } from './mark';

import type { CreateResolver } from '../types';
import * as fuzzy from './fuzzy';
import { createResolver as resolverOf, useFuzzy } from './resolve';

/** A resolver with the approximate search, which the view loads only when a note is not found. */
export const createResolver: CreateResolver = (ctx) => {
  useFuzzy(fuzzy);
  return resolverOf(ctx);
};
