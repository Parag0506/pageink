/**
 * Keep a fixed box over what is on the screen when the page is pinch zoomed, at the size it has
 * on an unzoomed page, so the controls inside it stay in reach and do not grow with the zoom.
 *
 * Fixed boxes follow the layout viewport. Zoomed in, that is larger than the screen and only
 * part of it shows. The box is sized to the visual viewport at scale 1, scaled back by the zoom,
 * and placed at the visual viewport's offsets. Its transform makes it the containing block of
 * the fixed boxes inside, so they keep their edges, now the edges of the screen. Where it really
 * is gets read back in client coordinates, as the live canvas does, and a box an ancestor moved
 * is put back over the visual viewport.
 *
 * Unzoomed it is left alone. It listens to the visual viewport's resize, which a zoom fires, and
 * to its scroll only while zoomed. A scroll writes two styles and reads no layout. Returns a
 * function that stops it.
 */
export function keepOnScreen(win: Window, el: HTMLElement): () => void {
  const vv = win.visualViewport;
  if (!vv) return () => {};
  const st = el.style;
  let on = false;
  /** How far an ancestor puts the box from where fixed boxes usually go. */
  let sx = 0;
  let sy = 0;
  const place = (): void => {
    st.left = `${vv.offsetLeft + sx}px`;
    st.top = `${vv.offsetTop + sy}px`;
  };
  const onScroll = (): void => {
    if (on) place();
  };
  const fit = (): void => {
    const s = vv.scale;
    if (Math.abs(s - 1) < 0.01 && !vv.offsetLeft && !vv.offsetTop) {
      if (on) {
        on = false;
        vv.removeEventListener('scroll', onScroll);
        st.cssText = '';
      }
      return;
    }
    if (!on) {
      on = true;
      vv.addEventListener('scroll', onScroll);
    }
    st.width = `${vv.width * s}px`;
    st.height = `${vv.height * s}px`;
    st.transformOrigin = '0 0';
    st.transform = `scale(${1 / s})`;
    place();
    const r = el.getBoundingClientRect();
    const dx = vv.pageLeft - win.scrollX - r.left;
    const dy = vv.pageTop - win.scrollY - r.top;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
      sx += dx;
      sy += dy;
      place();
    }
  };
  vv.addEventListener('resize', fit);
  fit();
  return () => {
    vv.removeEventListener('resize', fit);
    vv.removeEventListener('scroll', onScroll);
    st.cssText = '';
  };
}
