// The public surface of brief/: the contract types, and the functions that implement them.
// buildBrief uses classifyNote and groupIntents. createBuildBrief takes others, such as the
// stand-ins, for tests.

export {
  type BuildDeps,
  briefProblems,
  buildBrief,
  createBuildBrief,
  groupAlone,
  markSummary,
  standInClassify,
} from './build';
export { classifyNote } from './classify';
export { AGENT_SAY, type AgentCopy, type AgentCopyHost, agentCopy, finishAgentCopy } from './copy';
export { cleanText, KNOWN_ROLES, sourceHints } from './hints';
export { base64ToBlob, blobToBase64, briefImages, placeLabels, toAgentPicture } from './image';
export { groupIntents, NEAR_MS } from './intent';
export { resolveSelector, selectorFor } from './selector';
export { findTargets, nearbyBoxes, type View, viewOf } from './targets';
export { briefText, CUT_STEPS, cutBrief, cutSentence, fitBrief } from './text';
export * from './types';
