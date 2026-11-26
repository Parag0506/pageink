/** Serve `dir` on 127.0.0.1 with caching off. Port 0 picks a free one. */
export function serve(dir: string, port?: number): Promise<{ url: string; close: () => Promise<void> }>;
