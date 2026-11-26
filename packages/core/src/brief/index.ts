// The public surface of brief/: the contract types, and the functions that implement them.
// The classifier and the intent grouping plug into createBuildBrief (see build.ts).

export {
  type BuildDeps,
  briefProblems,
  buildBrief,
  createBuildBrief,
  groupAlone,
  markSummary,
  standInClassify,
} from './build';
export { cleanText, sourceHints } from './hints';
export { base64ToBlob, blobToBase64, briefImages, placeLabels, toAgentPicture } from './image';
export { resolveSelector, selectorFor } from './selector';
export { findTargets, nearbyBoxes } from './targets';
export { briefText } from './text';
export * from './types';
