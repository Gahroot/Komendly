For a short ad with an end line, copy `kit/finish.js` beside the film HTML, load it locally and build the lockup on a clean flat area. Reserve that space in the artwork, including the product's full sweep. Don't place an arbitrary card over a shot or redraw a supplied logo. Use the field colour that is already there. Use loaded font families and build before the first seek. Parent is a positioned, composition-sized HTML element.

```js
const words = OzFinish.title({frame:[1920,1080], zone:[1040,230,790,590],
  avoid:[[20,90,960,850]], brand:'FOLD', line:'Choose your finish.',
  field:'#152f35', ink:'#faf6e7', accent:'#ffd978', face:'Arial', align:'center'});
stage.append(words);
tl.fromTo(words,{opacity:0},{opacity:1,duration:.26},4.12);
```

Boxes are [left,top,width,height]. If a fit throws, reserve more space or give the copy a shot, don't clip or change requested words. Check the actual last frame at 360 wide. Keep the reading hold. Show the cause early: if a demo has an **empty** lead before its first action at 1.3 and settles at 4.3, use `const edit=OzFinish.pace(1.3,4.3)`; author key times and each matching `__cues` time via `edit.at(t)`. For a prebuilt paused timeline seek `edit.source(outputSeconds)` instead; never apply both to the same picture. No retime on a deliberate pause, speech, a musical sync point or baked sound. Do not label physical actions as reveals: name the material and motion. Use real recorded texture and quiet space, not synthetic whistles, bell beds or ticks. Keep pitched performance in the authored music, not auto effects.
