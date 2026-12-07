import { afterEach, expect, test } from 'vitest';
import { underInk } from './diag-place';

afterEach(() => {
  document.body.innerHTML = '';
});

test('underInk names each box that stays on the screen under the ink, its hits and its share, and the page between', () => {
  document.body.innerHTML = `<div style="height:3000px"></div>
    <div id="pl" class="player x" style="position:fixed;left:100px;top:100px;width:200px;height:100px;z-index:9"><iframe srcdoc="" style="border:0;width:200px;height:100px;display:block"></iframe></div>
    <div id="foot" style="position:fixed;left:0;right:0;top:250px;height:100px"><div id="wrap" style="position:fixed;left:50px;top:250px;width:300px;height:100px;z-index:5"></div></div>`;
  // 50 px on the player, 50 px of page, 50 px on the bar.
  const s = underInk({ x: 150 + scrollX, y: 150 + scrollY, w: 100, h: 150 });
  expect(s).toMatch(/^ink 150,150,100,150 sy 0 /);
  expect(s).toMatch(/div#pl\.player fixed hits\d+ share33 100,100,200,100 z9 top iframe frame:same/);
  expect(s).toMatch(/div#wrap fixed hits\d+ share33 50,250,300,100 z5 top div#wrap in div#foot fixed/);
  expect(s).toMatch(/page hits\d+ top /);
});
