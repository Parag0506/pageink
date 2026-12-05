// biome-ignore-all lint/suspicious/noTemplateCurlyInString: the samples are script source with template holes.
import { describe, expect, test } from 'vitest';
import { scanFile, scanHtml, scanJs } from '../../../scripts/readscan';

const rules = (src: string) => scanJs(src).map((f) => `${f.rule}:${f.detail}`);

describe('scanJs', () => {
  test('the core-js object-create code the Chrome Web Store quoted', () => {
    // From the store's warning about chunks/app-IqLZ_l6N.js in 0.2.1, kept as minified.
    const quoted =
      'var t = ai(), n = za(), r = Pi(), i = ra(), a = ia(), o = ji(), s = go(), c = `>`, l = `<`, u = `prototype`,' +
      ' d = `script`, f = s(`IE_PROTO`), p = function() {}, m = function(e) { return l + d + c + e + l + `/` + d + c },' +
      ' h = function(e) { e.write(m(``)); e.close(); var t = e.parentWindow.Object; return e = null, t },' +
      ' g = function() { var e = o(`iframe`), t = `java` + d + `:`, n; e.style.display = `none`; a.appendChild(e);' +
      ' e.src = String(t); n = e.contentWindow.document; n.open(); n.write(m(`document.F=Object`)); n.close();' +
      ' return n.F }, _, v = function() { try { _ = new ActiveXObject(`htmlfile`) } catch (e) {}' +
      ' v = typeof document < `u` ? document.domain && _ ? h(_) : g() : h(_); for (var e = r.length; e--;)' +
      ' delete v[u][r[e]]; return v() };';
    const found = rules(quoted);
    expect(found).toEqual(
      expect.arrayContaining([
        'built-word:<script',
        'built-word:</script',
        'built-word:javascript:',
        'hidden-property:prototype',
        'polyfill-marker:IE_PROTO',
        'polyfill-marker:ActiveXObject',
        'polyfill-marker:document.F=Object',
      ]),
    );
  });

  test('a word split across pieces, constants or a template is seen whole', () => {
    expect(rules('const a = "java" + "script:" + x;')).toEqual(['built-word:javascript:']);
    expect(rules('const s = "scr"; el.innerHTML = `<${s}ipt>`;')).toEqual(['built-word:<script']);
    expect(rules('function f(){ const p = "</"; return function(){ return p + "SCRIPT>"; }; }')).toEqual([
      'built-word:</script',
    ]);
    // A word whole in one literal is reported on its own, for a person to look at.
    expect(rules('const bad = (url) => url.startsWith("javascript:");')).toEqual(['word:javascript:']);
    // A parameter or a reassigned name is not a fixed string.
    expect(rules('function f(d){ return "java" + d + ":"; }')).toEqual([]);
    expect(rules('let d = "script"; d = x; const t = "java" + d + ":";')).toEqual([]);
  });

  test('string evaluation in each form', () => {
    expect(
      rules(
        'eval(s); window.eval(s); new Function("a", s); Function(s)(); globalThis.Function(s);' +
          'setTimeout("go()", 1); setInterval("a" + b, 2); (function(){}).constructor("return 1")();',
      ),
    ).toEqual([
      'eval:eval',
      'eval:eval',
      'eval:Function',
      'eval:Function',
      'eval:Function',
      'string-timer:setTimeout',
      'string-timer:setInterval',
      'eval:constructor',
    ]);
    expect(rules('setTimeout(go, 1); obj.evaluate(x); a.Function = 1;')).toEqual([]);
  });

  test('text written as escapes, char codes or base64 decoded at run time', () => {
    expect(rules(String.raw`const s = '\u{68}ack\x69ng';`)).toEqual(['escaped-text:hacking']);
    expect(rules(String.raw`const s = 'é—\x00\n';`)).toEqual([]);
    expect(rules('String.fromCharCode(104, 105, 33);')).toEqual(['char-codes:3 codes']);
    expect(rules('String.fromCharCode(c);')).toEqual([]);
    expect(rules("const s = atob('SSdtIGluIHVyIGJhc2U=');")).toEqual(['decoded-string:atob']);
    expect(rules('const s = atob(input);')).toEqual([]);
  });

  test('a sensitive property reached through a name in a variable', () => {
    expect(rules('const k = "innerHTML"; el[k] = html;')).toEqual(['hidden-property:innerHTML']);
    expect(rules('const KEY = "notes"; store[KEY] = v; el[i] = 1;')).toEqual([]);
  });

  test('long encoded blobs and data addresses', () => {
    const b64 = `${'QUJDRGFiY2QxMjM0'.repeat(20)}==`;
    const hex = 'a1b2c3d4'.repeat(30);
    expect(rules(`const a = "${b64}"; const b = "${hex}";`)).toEqual(['base64-blob:base64', 'hex-blob:hex']);
    expect(rules('const h = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";')).toEqual(
      [],
    );
    expect(rules(`const u = "data:image/png;base64,${b64}";`)).toEqual(['data-url:image/png']);
    expect(rules('const u = "data:text/javascript,alert(1)";')).toEqual(['data-url:text/javascript']);
    expect(rules('const u = "data:image/svg+xml;utf8,<svg/>";')).toEqual([]);
  });

  test('code loaded from somewhere else', () => {
    expect(rules('import("https://cdn.example/x.js"); importScripts("https://cdn.example/y.js");')).toEqual([
      'remote-code:importScripts https://cdn.example/y.js',
      'remote-code:"https://cdn.example/x.js"',
    ]);
    expect(rules('const c = "/cloud.js"; importScripts(c); import("./chunks/a.js");')).toEqual([]);
  });

  test('plain minified code has nothing to report', () => {
    expect(
      rules(
        'var e=`notes`,t=(n,r)=>{let i=n.get(e)??[];return i.push(r),n.set(e,i),i};' +
          'export function a(o){return o.map(s=>s*2).filter(Boolean)}' +
          'const u=document.createElement(`div`);u.textContent=`<b>`;',
      ),
    ).toEqual([]);
  });
});

describe('scanHtml and other files', () => {
  test('inline scripts, remote scripts, javascript addresses and inline handlers', () => {
    expect(
      scanHtml(
        '<script type="module" src="./main.js"></script><script src="https://cdn.example/x.js"></script>' +
          '<a href="javascript:void 0">x</a><button onclick="go()">y</button><!-- <script>eval(a)</script> -->',
      ).map((f) => `${f.rule}:${f.detail}`),
    ).toEqual(['remote-code:https://cdn.example/x.js', 'word:javascript:', 'eval:onclick=']);
  });

  test('the markers in any text file', () => {
    expect(scanFile('LICENSE-x.txt', 'core-js 3.47')).toEqual([
      { rule: 'polyfill-marker', detail: 'core-js' },
    ]);
    expect(scanFile('a.css', 'body{color:red}')).toEqual([]);
  });
});
