// Offline helper for authored spots. Never mutates an existing scene or timeline.
(() => {
  const luminance = (hex) => {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) throw Error("Use opaque #rrggbb colours");
    return [0.2126, 0.7152, 0.0722].reduce((sum, k, i) => {
      const c = parseInt(hex.slice(i * 2 + 1, i * 2 + 3), 16) / 255;
      return (
        sum + k * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
      );
    }, 0);
  };
  function contrast(a, b) {
    const x = luminance(a) + 0.05,
      y = luminance(b) + 0.05;
    return Math.max(x / y, y / x);
  }
  // All coordinates in composition units. Mount on a clean, stationary, solid field.
  function title({
    frame,
    zone,
    brand,
    line,
    field,
    ink,
    accent = ink,
    face = "Arial",
    body = face,
    weight = 800,
    align = "left",
    avoid = [],
  }) {
    const [W, H] = frame,
      [x, y, w, h] = zone;
    if (
      ![W, H, x, y, w, h].every(Number.isFinite) ||
      Math.min(W, H, w, h) <= 0 ||
      x < 0 ||
      y < 0 ||
      x + w > W ||
      y + h > H ||
      avoid.some(
        ([a, b, c, d]) => x < a + c && x + w > a && y < b + d && y + h > b,
      )
    )
      throw Error("Reserve a clear title zone");
    if (!brand.trim() || !line.trim()) throw Error("Missing closing copy");
    const fg = (color) =>
      contrast(field, color) >= 4.5
        ? color
        : luminance(field) > 0.179
          ? "#000000"
          : "#ffffff";
    const ctx = document.createElement("canvas").getContext("2d");
    const unit = W / 360,
      gap = 7 * unit,
      width = w - 4 * unit;
    function measure(text, font, bold, size) {
      ctx.font = `${bold} ${size}px ${font}`;
      const m = ctx.measureText(text);
      const left = Math.max(0, m.actualBoundingBoxLeft),
        right = Math.max(m.width, m.actualBoundingBoxRight);
      const up = Math.max(m.fontBoundingBoxAscent, m.actualBoundingBoxAscent);
      const down = Math.max(
        m.fontBoundingBoxDescent,
        m.actualBoundingBoxDescent,
      );
      return {
        text,
        font,
        bold,
        size,
        left,
        width: left + right,
        up,
        height: up + down,
        ink: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent,
      };
    }
    // Try the intact line first. Prefer balanced phrases to a tiny CTA or truncation.
    const words = line.trim().split(/\s+/);
    const options = [[line]];
    for (let i = 1; i < Math.min(words.length, 24); i++)
      options.push([words.slice(0, i).join(" "), words.slice(i).join(" ")]);
    let best;
    for (let pts = 16; pts >= 13 && !best; pts--) {
      for (const lines of options) {
        const copy = lines.map((s) => measure(s, body, 600, pts * unit));
        const max = Math.max(...copy.map((m) => m.width));
        if (max > width || Math.max(...copy.map((m) => m.ink)) < 10 * unit)
          continue;
        const available =
          h -
          gap -
          copy.reduce((a, m) => a + m.height, 0) -
          (copy.length - 1) * 4 * unit -
          4 * unit;
        const ref = measure(brand, face, weight, 100);
        const px = Math.floor(
          Math.min(
            50 * unit,
            (100 * width) / ref.width,
            (100 * available) / ref.height,
          ),
        );
        if (px < pts * unit * 1.2) continue;
        const head = measure(brand, face, weight, px);
        if (head.width > width || head.height > available) continue;
        if (!best || max < best.max)
          best = {
            head,
            copy,
            max,
            used: h - available + head.height - 4 * unit,
          };
        if (lines.length === 1) break;
      }
    }
    if (!best)
      throw Error("Widen the zone or give the exact copy its own shot");
    const node = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    node.setAttribute("viewBox", `0 0 ${w} ${h}`);
    Object.assign(node.style, {
      position: "absolute",
      left: `${(x / W) * 100}%`,
      top: `${(y / H) * 100}%`,
      width: `${(w / W) * 100}%`,
      height: `${(h / H) * 100}%`,
      background: field,
      pointerEvents: "none",
    });
    let cursor = (h - best.used) / 2;
    for (const m of [best.head, ...best.copy]) {
      const el = document.createElementNS(node.namespaceURI, "text");
      const offset = align === "center" ? (w - m.width) / 2 : 2 * unit;
      el.setAttribute("x", String(offset + m.left));
      el.setAttribute("y", String(cursor + m.up));
      Object.assign(el.style, {
        font: `${m.bold} ${m.size}px ${m.font}`,
        letterSpacing: "normal",
        textAnchor: "start",
        fill: fg(m === best.head ? accent : ink),
      });
      el.textContent = m.text;
      node.append(el);
      cursor += m.height + (m === best.head ? gap : 4 * unit);
    }
    return node;
  }
  // Reallocate dead lead-in to the demonstration, keeping the closing frame and
  // the motion's entire trajectory. Inverse mapping is for a scrubbed timeline.
  function pace(first, settled, { preserve = false } = {}) {
    if (
      !Number.isFinite(first) ||
      !Number.isFinite(settled) ||
      first < 0 ||
      settled <= first
    )
      throw Error("Invalid action interval");
    const start = preserve || first < 0.9 ? first : 0.35;
    function map(t, a, b) {
      if (t <= 0 || t >= settled || a === b) return t;
      return t < a
        ? (t * b) / a
        : b + ((t - a) * (settled - b)) / (settled - a);
    }
    return {
      at: (t) => map(t, first, start),
      source: (t) => map(t, start, first),
    };
  }
  window.OzFinish = Object.freeze({ title, pace, contrast });
})();
