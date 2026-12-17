// Ozzy Studio: a small, seekable SVG rig. Use plain, untransformed wrapper groups.
(() => {
  'use strict';
  const svg = 'http://www.w3.org/2000/svg';
  function element(id) {
    const el = document.getElementById(id);
    if (!(el instanceof SVGGraphicsElement)) throw new Error('Missing SVG part: ' + id);
    return el;
  }
  function finite(...numbers) {
    if (!numbers.every(Number.isFinite)) throw new TypeError('Rig coordinates must be finite numbers');
  }
  // Write absolute transforms only. Use the original drawing coordinates for the pivot.
  function joint(id, x, y) {
    const el = element(id);
    finite(x, y);
    const parent = el.parentElement;
    if (!parent?.id || !(parent instanceof SVGGraphicsElement) || el.hasAttribute('transform') || el.style.transform) {
      throw new Error('Use a fresh SVG group under a named support: ' + id);
    }
    el.style.transformBox = 'view-box';
    el.style.transformOrigin = '0 0';
    el.dataset.ozJoint = JSON.stringify([parent.id, x, y]);
    return ({degrees = 0, sx = 1, sy = 1} = {}) => {
      finite(degrees, sx, sy);
      el.setAttribute('transform', `translate(${x} ${y}) rotate(${degrees}) scale(${sx} ${sy}) translate(${-x} ${-y})`);
    };
  }
  // A graphic belongs INSIDE the same coordinate space as the moving surface.
  function skin(artId, surfaceId) {
    const art = element(artId), surface = element(surfaceId);
    if (art.parentElement !== surface.parentElement || art === surface || !(surface instanceof SVGGeometryElement) ||
        art.hasAttribute('transform') || art.hasAttribute('clip-path') || art.style.clipPath || art.style.transform) {
      throw new Error('Use an empty-transform sibling group for the skin: ' + artId);
    }
    const id = 'oz-skin-' + artId;
    if (!/^[a-zA-Z0-9_-]+$/.test(artId) || document.getElementById(id)) throw new Error('Use a unique simple skin id');
    const clip = document.createElementNS(svg, 'clipPath');
    clip.id = id;
    clip.setAttribute('clipPathUnits', 'userSpaceOnUse');
    const use = document.createElementNS(svg, 'use');
    use.setAttribute('href', '#' + surfaceId);
    clip.appendChild(use);
    art.before(clip);
    art.setAttribute('clip-path', `url(#${id})`);
  }
  // One absolute time drives all dependants. A tweened setter runs even on suppressed seeks.
  function clock(timeline, duration, pose) {
    finite(duration);
    if (duration <= 0) throw new RangeError('A positive duration is required');
    let time = 0;
    const driver = { get seconds() {return time;}, set seconds(t) {time=t; pose(t);} };
    pose(0);
    timeline.to(driver, {seconds:duration, duration, ease:'none', lazy:false}, 0);
  }
  function phase(time, start, end) {
    finite(time, start, end);
    if (end <= start) throw new RangeError('End must follow start');
    return Math.max(0, Math.min(1, (time-start)/(end-start)));
  }
  // A tool riding a flat surface: position follows the surface, not a second tween.
  // The same parent supplies the camera for both; y increases down the SVG.
  function ride(id, bottom) {
    const tool = element(id);
    finite(bottom);
    if (tool.hasAttribute('transform') || tool.style.transform) throw new Error('Use a fresh wrapper for travel: '+id);
    return (x, surfaceY, clearance = 0) => {
      finite(x, surfaceY, clearance);
      if (clearance < 0) throw new RangeError('Clearance must be nonnegative');
      tool.setAttribute('transform', `translate(${x} ${surfaceY-bottom-clearance})`);
    };
  }
  window.OzRig = Object.freeze({joint, skin, clock, phase, ride});
})();
