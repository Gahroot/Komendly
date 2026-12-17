# Keep parts connected when the camera moves
Use for original SVG mechanics, not a video overlay or a static slide. Copy `kit/rig.js` into the composition folder. Load `<script src="./rig.js"></script>` before the timeline script. Keep the normal paused GSAP timeline and register it as usual. Don't mix GSAP transforms, CSS transforms or transform-origin with a rig on the same node. Put the camera, placement and travel on outer groups. The rig owns one fresh group per joint.

```html
<g id="housing">
  <g id="arm"><!-- draw a handle hinged at (100,50) --></g>
  <g id="pad"><rect x="170" y="90" width="60" height="60"/></g>
  <g id="platen"><rect x="170" y="40" width="60" height="20"/></g>
</g>
```
```js
const arm = OzRig.joint('arm',100,50);
const pad = OzRig.joint('pad',200,150); // base pinned to housing
OzRig.clock(tl,6,t=>{
  const travel = OzRig.phase(t,1,2) - OzRig.phase(t,3,4);
  const face = 60 + 60*travel;
  document.getElementById('platen').setAttribute('transform',`translate(0 ${face-60})`);
  arm({degrees:-20+30*travel});
  pad({sy:(150-Math.max(90,face))/60}); // no compression before contact
  // e.g. start a flow only while face > 90. Never accumulate frame-to-frame.
});
```
The joint point is in the ORIGINAL local coordinates, not percentages or the screen. Pin an actual contact point. Use an id on its parent. Studio samples the declared joint against its support and reports separation. Release by moving the support itself or ending the shot; do not animate a second transform on the joint.

For surface markings: draw the shell as a path or rect and put its markings in an untransformed sibling group after it, under a common moving parent. Call `OzRig.skin('markings','shell')` once. It clips the markings to the current shell. For rolling along a long axis, shift or foreshorten the pattern INSIDE the marking group; never spin the stripes around the end of the object. Move the common parent for travel.

Check just before, during and after contact, then seek backwards. A joint passing does not validate the rest of the story. Check every transfer of force and whether the viewer sees a result.

For a tool traveling over a **flat** surface, put the tool in an untransformed wrapper. Call `const move = OzRig.ride('tool',108)` once (108 is the tool's bottom edge in the wrapper). Inside the clock, compute the surface height once: `const y = 400 + 50*OzRig.phase(t,1,3);` Set the surface top to that y, then `move(x,y)` while touching or `move(x,y,lift)` for positive clearance. Keep the contact patch horizontally over the surface. This is vertical contact in shared coordinates, not a simulation of slopes or bouncing.

Frame the entire sweep. A centered pivot can still swing the tip offscreen. Inspect the opening and the widest poses, leaving clearance for the stroke. If the tip clips, shift the camera or the entire assembly, not the pin alone. Studio reports sustained edge crossings as suggestions only; mark a deliberate close crop on the assembly with `data-oz-allow-crop`.
