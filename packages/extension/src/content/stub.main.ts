/**
 * The stub's entry, the same in every browser. The viewer and the tools are registered or
 * injected by the background when they are needed (CONTRACT 4).
 */
import { pickApi } from '../api';
import { startRelay } from './diag';
import { startLine } from './diag-line';
import { lazyLoad } from './modules';
import { startStub } from './stub';

const api = pickApi();
// The device check page hears from a diagnostics build, and every page shows its line. Other
// builds leave this out. The line starts before the stub: a stroke that capture turns into ink
// is stopped at the stub's window listeners, so a line listening after them never hears it.
if (__INK_DIAG__) startLine(window, api, __INK_DIAG_BUILD__);
startStub({ win: window, api, load: lazyLoad(api), penReady: __INK_PEN_READY__ });
if (__INK_DIAG__) {
  startRelay(window, api, {
    target: __INK_TARGET__,
    penReady: __INK_PEN_READY__,
    version: __INK_DIAG_BUILD__,
  });
}
