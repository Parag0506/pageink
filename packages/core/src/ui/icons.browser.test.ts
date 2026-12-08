import { expect, test } from 'vitest';
import { icon, iconNode } from './icons';

test('iconNode builds the same SVG as the markup, without innerHTML', () => {
  for (const name of ['draw', 'pen', 'hi', 'eraser', 'lasso', 'tray', 'nothing-by-this-name']) {
    const t = document.createElement('template');
    t.innerHTML = icon(name);
    const want = t.content.firstElementChild as SVGSVGElement;
    const got = iconNode(document, name);
    expect(got.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(got.outerHTML.replace(/\s+/g, ' ')).toBe(want.outerHTML.replace(/\s+/g, ' '));
  }
});

const pathOf = (name: string): string =>
  iconNode(document, name).querySelector('path')?.getAttribute('d') ?? '';

test('the pen, the marker and the eraser keep the drawings the project had before this branch', () => {
  // The pencil of the pen is the one Draw has always had. The marker's and the eraser's are as on main.
  expect(pathOf('pen')).toBe(pathOf('draw'));
  expect(pathOf('draw')).toBe(
    'M4 20l1.2-4.6L15.6 5a2.1 2.1 0 0 1 3 0l.4.4a2.1 2.1 0 0 1 0 3L8.6 18.8zM13.5 7l3.5 3.5',
  );
  expect(pathOf('hi')).toBe('M15.5 3.5l5 5-8.5 8.5-5-5zM7 12l-2.5 5 2.5 2.5 5-2.5');
  expect(pathOf('eraser')).toBe(
    'M8 20h12M4.6 15.4l9.8-9.8a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L11 19H8.2zM9 11l5 5',
  );
});

/**
 * The line through the ink of an icon, as the correlation of x with height: 1 when the shape lies
 * from lower left to upper right, -1 from upper left to lower right.
 */
function lean(name: string): number {
  const svg = iconNode(document, name);
  document.body.append(svg);
  const pts: [number, number][] = [];
  // One piece of line at a time. A flat one, such as the ground an eraser stands on, says nothing about the lean.
  for (const d of (svg.querySelector('path')?.getAttribute('d') ?? '').split(/(?=M)/)) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    svg.append(p);
    const box = p.getBBox();
    if (box.height < 1) continue;
    const n = p.getTotalLength();
    for (let i = 0; i <= 200; i++) {
      const q = p.getPointAtLength((n * i) / 200);
      pts.push([q.x, -q.y]);
    }
  }
  svg.remove();
  const mx = pts.reduce((a, q) => a + q[0], 0) / pts.length;
  const my = pts.reduce((a, q) => a + q[1], 0) / pts.length;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (const [x, y] of pts) {
    sxy += (x - mx) * (y - my);
    sxx += (x - mx) ** 2;
    syy += (y - my) ** 2;
  }
  return sxy / Math.sqrt(sxx * syy);
}

test('every drawing tool on the bar lies the same way: tip at the lower left, body rising to the upper right', () => {
  for (const name of ['pen', 'hi', 'eraser']) expect(lean(name), name).toBeGreaterThan(0.3);
});

test('the drawing tools are three different drawings', () => {
  const d = ['pen', 'hi', 'eraser'].map(pathOf);
  expect(new Set(d).size).toBe(3);
});
