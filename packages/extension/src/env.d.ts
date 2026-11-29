/// <reference types="chrome" />

/** Set per build in build/targets.ts. */
declare const __INK_TARGET__: 'chrome' | 'edge' | 'firefox' | 'safari';
/** This browser's store page for a rating. Empty on Safari (build/targets.ts RATE_URL). */
declare const __INK_RATE_URL__: string;
/** Default for cfg.penReady in this build. */
declare const __INK_PEN_READY__: boolean;
/** True only in the bench build, which keeps performance marks and measures. */
declare const __INK_BENCH__: boolean;
/** OAuth client ids from cloud-ids.json, or cloud-ids.local.json when present. */
declare const __INK_CLOUD_IDS__: { google: string; microsoft: string };
/** True only in the test build (INK_CLOUD_FAKE=1), which talks to a local fake of each provider. */
declare const __INK_CLOUD_FAKE__: boolean;
/** True only in a diagnostics build for the device check. Never in a release. */
declare const __INK_DIAG__: boolean;
/** The one origin that may receive diagnostics. Empty when __INK_DIAG__ is false. */
declare const __INK_DIAG_ORIGIN__: string;
/** The commit a diagnostics build was made from, for the line it shows. Empty when __INK_DIAG__ is false. */
declare const __INK_DIAG_BUILD__: string;
/** True only in the agent build (`wxt build --mode agent`), which keeps `__ink.agent`. Never in a store build. */
declare const __INK_AGENT__: boolean;
