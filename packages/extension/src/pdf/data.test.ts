import { expect, test } from 'vitest';
import { dataPath } from './data';

test('each kind names one folder of the package, and only the files PDF.js asks for', () => {
  expect(dataPath('cMapUrl', 'UniJIS-UCS2-H.bcmap')).toBe('/pdf/cmaps/UniJIS-UCS2-H.bcmap');
  expect(dataPath('standardFontDataUrl', 'FoxitDingbats.pfb')).toBe('/pdf/standard_fonts/FoxitDingbats.pfb');
  expect(dataPath('wasmUrl', 'openjpeg.wasm')).toBe('/pdf/wasm/openjpeg.wasm');
  expect(dataPath('wasmUrl', 'jbig2.wasm')).toBe('/pdf/wasm/jbig2.wasm');
});

test('anything else is refused', () => {
  for (const [kind, name] of [
    ['cMapUrl', '../manifest.json'],
    ['cMapUrl', 'a/b.bcmap'],
    ['cMapUrl', '..%2Fmanifest.bcmap'],
    ['standardFontDataUrl', 'LiberationSans-Regular.ttf'],
    ['standardFontDataUrl', 'Foxit/../x.pfb'],
    ['wasmUrl', 'qcms_bg.wasm'],
    ['wasmUrl', 'openjpeg_nowasm_fallback.js'],
    ['iccUrl', 'CGATS001Compat-v2-micro.icc'],
    ['toString', 'x.bcmap'],
  ])
    expect(dataPath(kind!, name!), `${kind} ${name}`).toBeNull();
});
