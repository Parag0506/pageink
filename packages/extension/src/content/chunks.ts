/**
 * The chunks the viewer's first pass waits for when a stored note needs them: live text, boxes,
 * references, approximate search, frames the top page can read, and frames whose PageInk says
 * what they show. On hosts with ink they are registered with the viewer
 * (../background/register.ts), so that pass never waits for a trip to the background for them.
 */
export const FIRST_PASS_CHUNKS = ['live', 'box', 'refs', 'fuzzy', 'inframe', 'framed'];
