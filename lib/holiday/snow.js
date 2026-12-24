// Screen-space snow drawn on one fixed 2D canvas over the page.
//
//   flakes    drift with the wind and are pushed around by the pointer
//   ledges    real page elements collect snow; sweeping over it knocks it off
//   particles powder, glints and gifts thrown by interactions
//   sleigh    Santa and four reindeer cross the sky; catch them for a loop
//
// It has to stay cheap next to the 3D scene, so per frame it only moves sprites:
// element positions are measured when the layout changes, piles and the sleigh
// team are painted ahead of time, and slow machines get fewer flakes.
//
// `snow` is the hand-off for the rest of the site: its methods are no-ops until
// a SnowField is mounted, so callers never need to check.
import { sound } from "./sound";

export const snow = {
  burst() {},
  glints() {},
  launchSleigh() {},
};

// What collects snow. `fixed` elements stay under the pointer while scrolling.
const LEDGES = [
  { selector: ".site-header nav", depth: 8, fixed: true },
  { selector: ".site-header .contact-button", depth: 7, fixed: true },
  { selector: ".holiday-sound", depth: 6, fixed: true },
  { selector: ".scene-toolbar", depth: 8, fixed: true },
  { selector: ".project-row", depth: 7 },
  { selector: ".tree-hold", depth: 8, grows: true },
  { selector: ".studio-disciplines > div", depth: 8 },
  { selector: ".approach-steps", depth: 10 },
  { selector: ".contact-email .contact-arrow", depth: 8 },
  { selector: ".case-identity", depth: 11 },
  { selector: ".case-visit", depth: 7 },
  { selector: ".case-next", depth: 9 },
];
const BIN = 5;
// Flakes thin out over running text so it stays easy to read.
const COPY = ".editorial-content :is(h2, h3, p), .hero-copy :is(h1, p), .legal-page :is(h1, h2, p, li, dl), main :is(h1, h2, p), .contact-email > span:first-child";
// They clear off controls altogether, so an icon is never mistaken for a flake.
const CONTROLS = [
  { selector: ".site-header :is(nav, a, button), .detail-header a, .holiday-sound, .contact-button, .scene-toolbar, .hero-copy :is(a, button)", fixed: true },
  { selector: ".text-link, .contact-arrow, .row-arrow, .row-category, .row-status, .tree-hold, .footer-line a, .footer-legal a, .case-visit, .case-next" },
];
const GLINT_COLORS = ["#fff3cf", "#ffd98a", "#ffffff", "#bfe6ff"];
const GIFT_COLORS = ["#d8283c", "#1f8f5f", "#e7b94e", "#3f79e8", "#ee5c9a"];

const between = (min, max) => min + Math.random() * (max - min);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function sprite(size, stops) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  stops.forEach(([at, color]) => gradient.addColorStop(at, color));
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  return canvas;
}

/** A six-armed crystal for the few flakes closest to the glass. */
function crystalSprite(size) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  const r = size / 2 - 3;
  context.translate(size / 2, size / 2);
  context.strokeStyle = "#f2f8ff";
  context.lineCap = "round";
  context.lineWidth = size / 22;
  context.shadowColor = "#bfdcff";
  context.shadowBlur = size / 12;
  context.beginPath();
  for (let arm = 0; arm < 6; arm++) {
    context.rotate(Math.PI / 3);
    context.moveTo(0, 0);
    context.lineTo(0, -r);
    for (const at of [0.42, 0.7]) {
      const twig = r * 0.3 * (1.35 - at);
      context.moveTo(-twig, -r * at - twig * 0.7);
      context.lineTo(0, -r * at);
      context.lineTo(twig, -r * at - twig * 0.7);
    }
  }
  context.stroke();
  return canvas;
}

/* ------------------------------------------------------------------ sleigh */

// Drawn facing right, in local units around each figure's own centre.
const ART = {
  deer:
    "M-21 -3C-19 -10 -10 -9 -2 -8C6 -7 10 -9 13 -13C16 -18 17 -23 21 -26C24 -28.500 28 -27 31 -24.500L37 -20.500C38.500 -19 37.500 -17 35.500 -17C31 -17 28 -17 26.500 -15.500C25 -11 22 -5 18 0C15 5 8 5 2 4C-5 3 -9 4 -13 5C-20 6 -23 3 -21 -3Z",
  tail: "M-20.500 -5C-24 -11 -28 -11 -29 -8C-28 -4 -24 -2 -21 -1Z",
  ear: "M21.500 -25C18 -29 14 -29.500 12.500 -27C14.500 -24 18 -23 21 -23.500Z",
  antlers:
    "M22.500 -27C20 -33 13 -35 13.500 -44M17.500 -33C20.500 -36 21 -39 20.500 -43M14.300 -37.500L7.500 -42M23.500 -27C26 -30 28 -32 27.500 -36",
  farAntler: "M25 -27.500C24 -34 19 -37 20 -46M22.500 -34C26 -37 27 -40 27 -44",
  body: "M-33 -21C-27 -20 -25 -12 -21 -6C-16 -2 -4 -2 4 -3C12 -4 18 -7 22 -13C25 -19 33 -21 36 -15C37 -11 33 -9 31 -11C31 -3 26 9 14 10L-16 10C-27 10 -31 0 -32 -8C-33 -14 -38 -16 -37 -20C-36.500 -22 -34 -22 -33 -21Z",
  swirl: "M-26 0C-16 6 6 6 24 -5M-19 5C-12 1 -8 3 -8 5.500",
  runner: "M-31 19H24C37 19 44 12 41 5C39 0.500 33 2 34.500 6.500M-15 10L-18 19M12 10L14 19",
  sack: "M-23 -5C-35 -18 -33 -36 -20 -39C-8 -42 1 -32 -1 -18L-4 -4Z",
  coat: "M0 -3C-2 -17 3 -25 10 -25C17 -25 20 -16 19 -4C12 -2 6 -2 0 -3Z",
  beard: "M9 -30C6.500 -22 13 -17 17 -22.500C18.500 -26 17.500 -28 15.500 -28C13 -27.500 11 -28 9 -30Z",
  hat: "M4.500 -32C5 -39 1 -41 -7 -38C-3 -45 12 -46 16.500 -33Z",
};
// Two joints per leg; `phase` staggers them into a gallop.
const LEGS = [
  { x: 13, y: 0, phase: 0.7, far: true },
  { x: -15, y: 1, phase: 3.7, far: true },
  { x: 15, y: 0, phase: 0 },
  { x: -13, y: 2, phase: 3 },
];
const TEAM = 4;
const SPACING = 71;
const HITCH = 80; // sleigh to the first reindeer
const TAIL = 40; // reach of the sleigh behind its own centre
const NOSE = 40;
const SLEIGH_LENGTH = HITCH + (TEAM - 1) * SPACING;
const RIM = "#ffe2a6";
const STRIDES = 16; // painted gallop frames
const POSE = { left: 46, top: 54, width: 92, height: 86 }; // sprite box around a figure's centre
const RIBBON = [0, 1, 2, 3, 4].map((i) => {
  const left = (1 - i / 5) ** 1.5;
  return { glow: `rgba(255,214,132,${(0.13 * left).toFixed(3)})`, core: `rgba(255,214,132,${(0.6 * left).toFixed(3)})`, taper: 0.25 + 0.75 * left };
});
const TURN = Math.PI * 2;

export class SnowField {
  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    this.flakeSprite = sprite(32, [
      [0, "rgba(255,255,255,1)"],
      [0.35, "rgba(244,249,255,.9)"],
      [1, "rgba(220,236,255,0)"],
    ]);
    this.glowSprite = sprite(48, [
      [0, "rgba(255,246,214,1)"],
      [0.18, "rgba(255,214,130,.55)"],
      [1, "rgba(255,190,90,0)"],
    ]);
    this.noseSprite = sprite(48, [
      [0, "rgba(255,220,210,1)"],
      [0.2, "rgba(255,60,60,.75)"],
      [1, "rgba(255,30,40,0)"],
    ]);
    this.crystal = crystalSprite(44);
    this.art = Object.fromEntries(Object.entries(ART).map(([name, d]) => [name, new Path2D(d)]));
    this.flakes = [];
    this.particles = [];
    this.ledges = [];
    this.quiet = []; // boxes of visible text and controls, where flakes thin out
    this.pointer = { x: -999, y: -999, vx: 0, vy: 0, time: 0, lastX: -999, lastY: -999 };
    this.time = 0;
    this.last = 0;
    this.scrollY = this.seenY = window.scrollY;
    this.dirty = true; // element positions need measuring
    this.rest = 0; // seconds until they may be measured again
    this.settling = false;
    this.quality = 1; // share of the flakes that is drawn
    this.pace = 16; // smoothed frame time, ms
    this.paceClock = 0;
    this.poses = null; // the sleigh team's sprite sheet
    this.beat = 0;
    this.sleigh = null;
    this.nextSleigh = 9;
    this.frame = 0;
    this.reading = document.getElementsByClassName("is-reading"); // live: an open venture
    this.onSleigh = () => {}; // (box | null) keeps a clickable target over the sleigh

    this.resize = this.resize.bind(this);
    this.scrolled = () => {
      this.scrollY = window.scrollY;
    };
    this.remeasure = () => {
      this.dirty = true;
    };
    // Reveals slide in with `translate`; colour transitions move nothing.
    this.moved = (event) => {
      if (event.propertyName === "translate") this.dirty = true;
    };
    this.tick = this.tick.bind(this);
    this.move = this.move.bind(this);
    this.visibility = this.visibility.bind(this);
    this.resize();
    this.sizes = new ResizeObserver(this.resize); // also fires when the scrollbar goes
    this.sizes.observe(canvas);
    this.sizes.observe(document.body);
    this.changes = new MutationObserver(this.remeasure); // pages and panels swapping
    this.changes.observe(document.body, { childList: true, subtree: true });
    document.fonts?.ready.then(this.remeasure);
    window.addEventListener("scroll", this.scrolled, { passive: true });
    window.addEventListener("pointermove", this.move, { passive: true });
    document.addEventListener("transitionend", this.moved);
    document.addEventListener("visibilitychange", this.visibility);
    this.frame = requestAnimationFrame(this.tick);

    snow.burst = (x, y, options) => this.burst(x, y, options);
    snow.glints = (x, y, count) => this.glints(x, y, count);
    snow.launchSleigh = () => {
      if (!this.sleigh) this.nextSleigh = 0;
    };
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.sizes.disconnect();
    this.changes.disconnect();
    window.removeEventListener("scroll", this.scrolled);
    document.removeEventListener("transitionend", this.moved);
    window.removeEventListener("pointermove", this.move);
    document.removeEventListener("visibilitychange", this.visibility);
    snow.burst = snow.glints = snow.launchSleigh = () => {};
    this.onSleigh(null);
  }

  resize() {
    // The canvas box, not innerWidth, which counts the scrollbar and would
    // squeeze every pile off its element.
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    this.dirty = true;
    if (width === this.width && height === this.height) return; // only the page grew
    this.width = this.canvas.width = width;
    this.height = this.canvas.height = height; // one pixel per CSS pixel: snow is soft anyway
    this.populate();
  }

  populate() {
    const count = Math.round(clamp((this.width * this.height) / 12500, 34, 120) * this.quality);
    while (this.flakes.length < count) this.flakes.push(this.flake({}, true));
    this.flakes.length = count;
    // Crystals last, so the canvas switches sprite once a frame.
    this.flakes.forEach((flake, i) => {
      flake.crystal = i >= count * 0.9;
      if (flake.crystal) flake.depth = 0.95;
    });
  }

  /** Fewer flakes when frames run long, back up once there is room again. */
  adapt(dt) {
    this.pace += (dt * 1000 - this.pace) * 0.04;
    this.paceClock += dt;
    if (this.pace > 25 && this.quality > 0.35 && this.paceClock > 1.5) this.quality *= 0.7;
    else if (this.pace < 18 && this.quality < 1 && this.paceClock > 10) this.quality = Math.min(1, this.quality / 0.7);
    else return;
    this.paceClock = 0;
    this.populate();
  }

  visibility() {
    cancelAnimationFrame(this.frame);
    this.last = 0;
    if (!document.hidden) this.frame = requestAnimationFrame(this.tick);
  }

  move(event) {
    if (event.pointerType === "touch") return;
    const now = performance.now();
    const dt = Math.max(8, now - this.pointer.time) / 1000;
    if (this.pointer.x > -900 && dt < 0.2) {
      this.pointer.vx = clamp((event.clientX - this.pointer.x) / dt, -2600, 2600);
      this.pointer.vy = clamp((event.clientY - this.pointer.y) / dt, -2600, 2600);
    }
    this.pointer.x = event.clientX;
    this.pointer.y = event.clientY;
    this.pointer.time = now;
  }

  flake(flake, anywhere) {
    const depth = flake.crystal ? 0.95 : Math.random() ** 1.7;
    flake.depth = depth;
    flake.size = 2.2 + depth * 7;
    flake.x = between(-40, this.width + 40);
    flake.y = anywhere ? between(0, this.height) : between(-60, -8);
    flake.vx = 0;
    flake.vy = 0;
    flake.fall = 24 + depth * 62;
    flake.phase = Math.random() * 6.28;
    flake.alpha = flake.crystal ? 0.6 : 0.35 + depth * 0.5;
    flake.veil = flake.over = 1;
    return flake;
  }

  /* --------------------------------------------------------------- ledges */

  /** After a layout change: picks up new elements, forgets removed ones, measures all. */
  findLedges() {
    const known = new Map(this.ledges.map((ledge) => [ledge.element, ledge]));
    const next = [];
    for (const { selector, depth, fixed, grows } of LEDGES) {
      for (const element of document.querySelectorAll(selector)) {
        const width = element.offsetWidth;
        if (!width) continue;
        const old = known.get(element);
        if (old?.width === width) {
          this.measure(old);
          next.push(old);
          continue;
        }
        const height = element.offsetHeight;
        const radius = Math.min(parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0, height / 2, width / 2);
        const bins = Math.max(4, Math.ceil(width / BIN) + 1);
        const seed = Math.random() * 100;
        const target = new Float32Array(bins);
        const under = new Float32Array(bins); // how far the pile hangs over the edge
        const drop = new Float32Array(bins); // how far a rounded corner falls away
        const grain = new Float32Array(bins); // 0..1: where snow catches first when it returns
        for (let i = 0; i < bins; i++) {
          const x = (i / (bins - 1)) * width;
          const inset = Math.min(x, width - x);
          const wave = 0.8 + 0.17 * Math.sin(i * 0.11 + seed) + 0.12 * Math.sin(i * 0.37 + seed * 2.3) + 0.05 * Math.sin(i * 0.9 + seed);
          let hold = Math.sqrt(Math.min(1, inset / 26));
          if (inset < radius) {
            // Snow slides off where the corner gets steep.
            const level = Math.sqrt(1 - (1 - inset / radius) ** 2);
            drop[i] = radius * (1 - level);
            const grip = clamp((level - 0.5) / 0.42, 0, 1);
            hold = grip * grip * (3 - 2 * grip);
          }
          target[i] = depth * wave * hold;
          grain[i] = clamp(0.5 + 0.34 * Math.sin(i * 0.8 + seed * 3.1) + 0.3 * Math.sin(i * 1.9 + seed), 0, 1);
          under[i] = (1.6 + 1.5 * Math.max(0, Math.sin(i * 0.52 + seed * 1.7)) + 1.1 * Math.max(0, Math.sin(i * 1.3 + seed))) * hold;
        }
        const ledge = {
          element, fixed, grows, scale: 1, width, height, radius, target, under, drop, grain,
          heights: target.map((h) => h * 0.7),
          room: Math.ceil(depth * 1.3) + 2, // canvas space above the edge
          stage: fixed ? element.closest(".experience-stage") : null,
          reveal: element.closest(".will-reveal"),
          canvas: document.createElement("canvas"),
          stale: true, age: 0, alpha: 1,
        };
        this.measure(ledge);
        next.push(ledge);
      }
    }
    this.ledges = next;
    this.nav = next.find(({ element }) => element.matches(".site-header nav"));

    this.quiet = [];
    this.keepQuiet(COPY, { veil: 0.3, margin: 5 });
    for (const { selector, fixed } of CONTROLS) this.keepQuiet(selector, { veil: 0, margin: 14, fixed });
  }

  /** Centred on the box, so a control that turns on hover keeps its pile level. */
  measure(ledge) {
    const rect = ledge.element.getBoundingClientRect();
    if (ledge.grows) ledge.scale = rect.width / ledge.width;
    ledge.left = rect.left + (rect.width - ledge.width * ledge.scale) / 2;
    ledge.top = rect.top + (rect.height - ledge.height * ledge.scale) / 2 + (ledge.fixed ? 0 : this.scrollY);
    const { reveal } = ledge;
    // Wait for a row that is still sliding in.
    ledge.waiting = !!reveal?.classList.contains("will-reveal") && (!reveal.classList.contains("is-revealed") || !["none", "0px"].includes(getComputedStyle(reveal).translate));
  }

  keepQuiet(selector, { veil, margin, fixed }) {
    const shift = fixed ? 0 : this.scrollY; // boxes are kept in page space unless pinned
    for (const element of document.querySelectorAll(selector)) {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      if (right <= left) continue;
      this.quiet.push({ left: left - margin, right: right + margin, top: top - margin + shift, bottom: bottom + margin + shift, fixed, veil });
    }
  }

  /** Repaints a pile into its own small canvas; frames in between just copy it. */
  paintLedge(ledge) {
    const { heights, under, drop, grain, width, room, radius } = ledge;
    const last = heights.length - 1;
    const step = width / last;
    const tall = room + radius * 0.5 + 8;
    ledge.tall = tall;
    ledge.canvas.width = Math.ceil(width); // also clears it
    ledge.canvas.height = Math.ceil(tall);
    const context = ledge.canvas.getContext("2d");
    // Thin snow never becomes a line along the edge: below a patchy threshold a
    // bin is bare, so a pile breaks into clumps and is then gone.
    const cover = (i) => {
      const t = clamp((heights[i] - 0.9 - 1.2 * (1 - grain[i])) / 1.3, 0, 1);
      return t * t * (3 - 2 * t);
    };
    const covers = Array.from(heights, (_, i) => cover(i));
    context.beginPath();
    for (let i = 0; i <= last; i++) {
      if (!covers[i]) continue;
      let end = i;
      while (end < last && covers[end + 1]) end++;
      let peak = 0;
      for (let k = i; k <= end; k++) peak = Math.max(peak, heights[k] * covers[k]);
      if (peak < 0.9) {
        i = end; // a sliver would read as a scratch, not snow
        continue;
      }
      const from = Math.max(0, i - 1);
      const to = Math.min(last, end + 1);
      context.moveTo(from * step, room + drop[from]);
      for (let k = i; k <= end; k++) context.lineTo(k * step, room + drop[k] - heights[k] * covers[k]);
      context.lineTo(to * step, room + drop[to]);
      for (let k = end; k >= i; k--) context.lineTo(k * step, room + drop[k] + under[k] * covers[k]);
      context.closePath();
      i = end;
    }
    const shade = context.createLinearGradient(0, 0, 0, room + 5 + radius * 0.3);
    shade.addColorStop(0, "#ffffff");
    shade.addColorStop(0.62, "#eef5ff");
    shade.addColorStop(0.86, "#cfe0f4");
    shade.addColorStop(1, "#9dbbdd");
    context.fillStyle = shade;
    context.fill();
  }

  drawLedge(ledge, dt) {
    // The stage's own controls ride along with it while it scrolls away.
    if (ledge.stage && this.settling) this.measure(ledge);
    let top = ledge.fixed ? ledge.top : ledge.top - this.scrollY;
    if (top > this.height + 20 || top < -40) return;
    // A button that swells on hover and gives when pressed takes its snow along.
    if (ledge.grows) {
      this.measure(ledge);
      top = ledge.top - this.scrollY;
    }
    const { left, scale } = ledge;

    let alpha = 1;
    if (ledge.stage) {
      const { style } = ledge.stage;
      alpha = style.visibility === "hidden" ? 0 : Number(style.getPropertyValue("--stage-visibility") || 1);
      alpha *= clamp((top - 96) / 50, 0, 1); // the stage scrolls away under the header
    } else if (!ledge.fixed) {
      // Rows pass beneath the header, and on phones beneath the nav at the
      // bottom: melt their snow before it gets there.
      alpha = clamp((top - 96) / 50, 0, 1);
      if (this.navTop > this.height / 2) alpha *= clamp((this.navTop - 8 - top) / 40, 0, 1);
      ledge.alpha = ledge.waiting ? 0 : Math.min(1, ledge.alpha + dt * 1.6);
      alpha *= ledge.alpha;
    }
    if (ledge === this.nav) this.navTop = top;
    if (alpha < 0.01) return;

    const { heights, target } = ledge;
    const { pointer } = this;
    const last = heights.length - 1;
    const step = (ledge.width * scale) / last;
    ledge.age += dt;

    // Sweep along the pointer's whole path since the last frame, so a fast
    // flick clears everything it crossed.
    const { x: px, y: py, lastX, lastY } = pointer;
    const dx = px - lastX;
    const dy = py - lastY;
    const travel = dx * dx + dy * dy;
    const near = 20 + ledge.room;
    if (
      travel > 1 && lastX > -900 &&
      Math.min(py, lastY) < top + near && Math.max(py, lastY) > top - near &&
      Math.min(px, lastX) < left + ledge.width * scale + 24 && Math.max(px, lastX) > left - 24
    ) {
      let knocked = 0;
      for (let i = 0; i <= last; i++) {
        if (heights[i] < 0.6) continue;
        const x = left + i * step;
        const y = top + ledge.drop[i] * scale;
        const t = clamp(((x - lastX) * dx + (y - lastY) * dy) / travel, 0, 1);
        const distance = Math.hypot(lastX + dx * t - x, lastY + dy * t - y);
        if (distance > 24) continue;
        const removed = heights[i] * Math.min(1, 1.25 * (1 - distance / 24));
        heights[i] -= removed;
        knocked += removed;
        if (Math.random() < removed * 0.16) this.powder(x, y - heights[i], pointer.vx * 0.16, -40 - Math.random() * 70);
      }
      if (knocked > 5) sound.crunch((px / this.width) * 2 - 1, clamp(knocked / 60, 0.3, 1));
      if (knocked > 0) ledge.stale = true;
    }
    // It snows back over some ten seconds, in clumps that then join up.
    if (ledge.stale || ledge.age > 0.09) {
      let moved = ledge.stale;
      for (let i = 0; i <= last; i++) {
        const gap = target[i] - heights[i];
        if (gap < 0.05) continue;
        heights[i] += gap * (1 - Math.exp(-ledge.age * (0.13 + 0.2 * ledge.grain[i])));
        moved = true;
      }
      if (moved) this.paintLedge(ledge);
      ledge.age = 0;
      ledge.stale = false;
    }

    this.context.globalAlpha = alpha;
    const { canvas, room } = ledge;
    if (scale === 1) this.context.drawImage(canvas, Math.round(left), Math.round(top - room));
    else this.context.drawImage(canvas, left, top - room * scale, canvas.width * scale, canvas.height * scale);
    this.context.globalAlpha = 1;
  }

  /** Knocks the snow off a control, e.g. when it is pressed. */
  shed(element) {
    for (const ledge of this.ledges) {
      if (!(ledge.element === element || ledge.element.contains(element) || element.contains(ledge.element))) continue;
      const box = ledge.element.getBoundingClientRect();
      const { heights, drop } = ledge;
      const reach = element.getBoundingClientRect();
      for (let i = 0; i < heights.length; i++) {
        const x = box.left + (i / (heights.length - 1)) * box.width;
        if (x < reach.left - 8 || x > reach.right + 8) continue;
        if (Math.random() < heights[i] * 0.07) this.powder(x, box.top + drop[i] - heights[i], 0, -50 - Math.random() * 60);
        heights[i] *= 0.1;
      }
      ledge.stale = true;
    }
  }

  /* ------------------------------------------------------------ particles */

  add(particle) {
    if (this.particles.length > 420) this.particles.shift();
    particle.age = 0;
    this.particles.push(particle);
  }

  powder(x, y, vx, vy, size = between(2, 6)) {
    this.add({ kind: "powder", veil: 1, x, y, vx: vx + between(-40, 40), vy, size, life: between(0.5, 1.15), gravity: 330, drag: 1.5 });
  }

  /** A snowball going off at a point in the viewport. */
  burst(x, y, { count = 46, power = 1, glints = true } = {}) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * 6.283;
      const speed = between(40, 400) * power * Math.sqrt(Math.random());
      this.powder(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed - 70 * power, between(2, 10));
    }
    if (glints) this.glints(x, y, 12);
    for (const flake of this.flakes) {
      const dx = flake.x - x;
      const dy = flake.y - y;
      const distance = Math.hypot(dx, dy) + 1;
      if (distance > 300) continue;
      const push = ((300 - distance) / 300) * 420 * power;
      flake.vx += (dx / distance) * push;
      flake.vy += (dy / distance) * push;
    }
  }

  glints(x, y, count = 8) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * 6.283;
      const speed = between(20, 210);
      this.add({
        kind: "glint",
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 40,
        size: between(3, 8),
        life: between(0.5, 1.3),
        gravity: 90,
        drag: 1.6,
        color: GLINT_COLORS[i % GLINT_COLORS.length],
      });
    }
  }

  gifts(x, y) {
    for (let i = 0; i < 9; i++) {
      this.add({
        kind: "gift",
        x: x + between(-30, 30),
        y,
        vx: between(-150, 150),
        vy: between(-190, -40),
        size: between(13, 25),
        life: 4,
        gravity: 420,
        drag: 0.35,
        spin: between(-4, 4),
        color: GIFT_COLORS[i % GIFT_COLORS.length],
      });
    }
    this.glints(x, y, 26);
  }

  drawParticles(dt) {
    const { context } = this;
    this.particles = this.particles.filter((p) => {
      p.age += dt;
      if (p.age > p.life || p.y > this.height + 60) return false;
      const drag = Math.exp(-p.drag * dt);
      p.vx *= drag;
      p.vy = p.vy * drag + p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const left = 1 - p.age / p.life;
      if (p.kind === "powder") {
        const over = this.quiet.some((box) => box.fixed && p.x > box.left + 10 && p.x < box.right - 10 && p.y > box.top + 14 && p.y < box.bottom - 10);
        p.veil += ((over ? 0 : 1) - p.veil) * 0.3; // never dusts an icon
        context.globalAlpha = Math.min(1, left * 1.6) * 0.9 * p.veil;
        context.drawImage(this.flakeSprite, p.x - p.size, p.y - p.size, p.size * 2, p.size * 2);
      } else if (p.kind === "glint") {
        const size = p.size * left * (0.65 + 0.35 * Math.sin(p.age * 26 + p.size));
        context.globalAlpha = left;
        context.strokeStyle = p.color;
        context.lineWidth = 1.3;
        context.beginPath();
        context.moveTo(p.x - size, p.y);
        context.lineTo(p.x + size, p.y);
        context.moveTo(p.x, p.y - size);
        context.lineTo(p.x, p.y + size);
        context.stroke();
      } else {
        const s = p.size;
        context.save();
        context.globalAlpha = Math.min(1, left * 4);
        context.translate(p.x, p.y);
        context.rotate(p.spin * p.age);
        context.fillStyle = p.color;
        context.fillRect(-s / 2, -s / 2, s, s);
        context.fillStyle = "#00000026";
        context.fillRect(-s / 2, s * 0.12, s, s * 0.38);
        context.fillStyle = "#fff3d2";
        context.fillRect(-s * 0.09, -s / 2, s * 0.18, s);
        context.fillRect(-s / 2, -s * 0.09, s, s * 0.18);
        context.strokeStyle = "#fff3d2";
        context.lineWidth = s * 0.09;
        context.beginPath();
        context.ellipse(-s * 0.16, -s * 0.61, s * 0.16, s * 0.1, 0.5, 0, 6.29);
        context.ellipse(s * 0.16, -s * 0.61, s * 0.16, s * 0.1, -0.5, 0, 6.29);
        context.stroke();
        context.restore();
      }
      return true;
    });
    context.globalAlpha = 1;
  }

  /* --------------------------------------------------------------- sleigh */

  /** Gold rim around a filled shape. */
  shape(path, fill, rim = RIM, width = 2.4) {
    const { context } = this;
    if (rim) {
      context.strokeStyle = rim;
      context.lineWidth = width;
      context.stroke(path);
    }
    context.fillStyle = fill;
    context.fill(path);
  }

  stroke(path, color, width) {
    this.context.strokeStyle = color;
    this.context.lineWidth = width;
    this.context.stroke(path);
  }

  dot(x, y, radius, color) {
    this.context.fillStyle = color;
    this.context.beginPath();
    this.context.arc(x, y, radius, 0, 6.29);
    this.context.fill();
  }

  star(x, y, size, phase) {
    const s = size * (0.6 + 0.4 * Math.sin(this.time * 5 + phase));
    this.context.drawImage(this.glowSprite, x - s, y - s, s * 2, s * 2);
  }

  /** Paints Santa and one full gallop into a sheet; every flight reuses it. */
  paintTeam() {
    const sharp = clamp(this.sleigh.scale, 0.6, 1.2) * 1.5; // spare pixels, since figures turn
    const sheet = document.createElement("canvas");
    sheet.width = Math.ceil(POSE.width * sharp) * 6;
    sheet.height = Math.ceil(POSE.height * sharp) * 3;
    const screen = this.context;
    this.context = sheet.getContext("2d");
    this.context.lineJoin = this.context.lineCap = "round";
    for (let i = 0; i <= STRIDES; i++) {
      const x = (i % 6) * Math.ceil(POSE.width * sharp);
      const y = Math.floor(i / 6) * Math.ceil(POSE.height * sharp);
      this.context.setTransform(sharp, 0, 0, sharp, x + POSE.left * sharp, y + POSE.top * sharp);
      if (i === STRIDES) this.drawSanta();
      else this.drawReindeer((i / STRIDES) * TURN);
    }
    this.context = screen;
    this.poses = { sheet, sharp };
  }

  drawPose(index) {
    const { sheet, sharp } = this.poses;
    const width = Math.ceil(POSE.width * sharp);
    const height = Math.ceil(POSE.height * sharp);
    this.context.drawImage(sheet, (index % 6) * width, Math.floor(index / 6) * height, width, height, -POSE.left, -POSE.top, width / sharp, height / sharp);
  }

  drawNose() {
    const glow = 13 + 2.5 * Math.sin(this.time * 6);
    this.context.drawImage(this.noseSprite, 37 - glow, -19.5 - glow, glow * 2, glow * 2);
    this.dot(37, -19.5, 2.7, "#ff3b46");
    this.dot(36.3, -20.4, 0.8, "#ffd9d6");
  }

  drawReindeer(gallop) {
    const { context, art } = this;
    const legs = LEGS.map(({ x, y, phase, far }) => {
      const swing = gallop + phase;
      const upper = 0.12 + 0.82 * Math.sin(swing);
      const lower = upper - 0.25 - 1.05 * Math.max(0, Math.cos(swing)); // folds on the way forward
      const kx = x + Math.sin(upper) * 10;
      const ky = y + Math.cos(upper) * 10;
      return { x, y, kx, ky, hx: kx + Math.sin(lower) * 11, hy: ky + Math.cos(lower) * 11, far };
    });
    const drawLegs = (far, color, thigh, shank) => {
      context.strokeStyle = color;
      for (const leg of legs) {
        if (!!leg.far !== far) continue;
        context.lineWidth = thigh;
        context.beginPath();
        context.moveTo(leg.x, leg.y);
        context.lineTo(leg.kx, leg.ky);
        context.stroke();
        context.lineWidth = shank;
        context.beginPath();
        context.moveTo(leg.kx, leg.ky);
        context.lineTo(leg.hx, leg.hy);
        context.stroke();
      }
    };
    this.stroke(art.farAntler, "#a98452", 1.5);
    drawLegs(true, "#a98452", 4.6, 3.2);
    drawLegs(true, "#3a2219", 2.6, 1.6);
    drawLegs(false, RIM, 6.6, 3.8);
    this.stroke(art.tail, RIM, 2.4);
    this.stroke(art.deer, RIM, 2.6);
    drawLegs(false, "#7b4a2c", 4.4, 1.9);
    this.shape(art.deer, "#7b4a2c", null);
    this.shape(art.tail, "#f1dcc0", null);
    this.shape(art.ear, "#8e5a38", RIM, 1.6);
    this.stroke(art.antlers, RIM, 1.9);
    this.dot(29, -22.5, 1.1, "#1a0f0c");
    // Harness, with a bell on the chest.
    context.strokeStyle = "#e0304a";
    context.lineWidth = 2.4;
    context.beginPath();
    context.moveTo(12.5, -12);
    context.quadraticCurveTo(20, -9, 21.5, -5);
    context.moveTo(3, -7.8);
    context.quadraticCurveTo(5.5, -1, 3.5, 4.2);
    context.stroke();
    this.dot(20.5, -5.5, 1.9, "#ffd36e");
  }

  drawSanta() {
    const { context, art } = this;
    // Presents peeking out of the sack.
    context.save();
    context.translate(-22, -38);
    context.rotate(-0.25);
    context.fillStyle = "#1f8f5f";
    context.fillRect(-6, -8, 12, 12);
    context.fillStyle = "#ffe2a6";
    context.fillRect(-1.2, -8, 2.4, 12);
    context.translate(14, 2);
    context.rotate(0.55);
    context.fillStyle = "#3f79e8";
    context.fillRect(-5, -8, 10, 12);
    context.fillStyle = "#ffffff";
    context.fillRect(-1, -8, 2, 12);
    context.restore();
    this.shape(art.sack, "#9a6a3c");
    this.shape(art.coat, "#d8283c");
    this.stroke(art.runner, RIM, 2.6);
    this.shape(art.body, "#a5162c", RIM, 3);
    this.stroke(art.swirl, "#ffd36e", 1.5);
    // Head, then beard, hat and the arm that holds the reins.
    this.dot(11.5, -30, 5.6, "#f3c6a2");
    this.shape(art.beard, "#ffffff", null);
    this.shape(art.hat, "#e0304a", null);
    context.strokeStyle = "#ffffff";
    context.lineWidth = 3.2;
    context.beginPath();
    context.moveTo(5.5, -32);
    context.lineTo(16.5, -32.5);
    context.stroke();
    this.dot(-7.5, -37.5, 2.7, "#ffffff");
    this.dot(15.2, -29.7, 0.8, "#1a0f0c");
    context.strokeStyle = "#e84257";
    context.lineWidth = 5.4;
    context.beginPath();
    context.moveTo(9, -18);
    context.lineTo(20, -15);
    context.stroke();
    this.dot(19.5, -15.1, 3, "#ffffff");
    this.dot(23, -14.4, 2.7, "#241a1c");
  }

  /** Where something `distance` along the flight path is, including the loop. */
  flight(distance) {
    const { base, scale, loop } = this.sleigh;
    const height = (x) => base + Math.sin(x * 0.0042) * 34 * scale - (x / this.width) * 60;
    const straight = (x) => ({ x, y: height(x), angle: Math.atan((height(x + 8) - height(x - 8)) / 16) });
    if (!loop || distance < loop.start) return straight(distance);
    const around = Math.PI * 2 * loop.radius;
    if (distance > loop.start + around) return straight(distance - around);
    const turn = (distance - loop.start) / loop.radius;
    const from = straight(loop.start);
    const dx = Math.sin(turn) * loop.radius;
    const dy = -(1 - Math.cos(turn)) * loop.radius;
    const cos = Math.cos(from.angle);
    const sin = Math.sin(from.angle);
    return { x: from.x + dx * cos - dy * sin, y: from.y + dx * sin + dy * cos, angle: from.angle - turn };
  }

  drawSleigh(dt) {
    const blocked = this.reading.length > 0;
    if (!this.sleigh) {
      this.nextSleigh -= dt;
      if (this.nextSleigh > 0) return;
      if (blocked || document.querySelector("dialog[open]")) {
        this.nextSleigh = 1; // look again in a second
        return;
      }
      const scale = clamp(this.width / 1440, 0.56, 1.1);
      this.sleigh = { at: -(SLEIGH_LENGTH + NOSE) * scale, scale, base: this.height * between(0.24, 0.36), bell: 0, loop: null, alpha: 1 };
      if (!this.poses) this.paintTeam();
    }
    const sleigh = this.sleigh;
    const { context } = this;
    const { scale } = sleigh;
    sleigh.at += dt * (sleigh.loop ? 400 : 150) * Math.max(0.7, scale);
    // Bow out if a venture opens mid-flight.
    if (blocked) sleigh.alpha -= dt * 3;
    const units = [0, ...Array.from({ length: TEAM }, (_, i) => HITCH + i * SPACING)].map((offset) => this.flight(sleigh.at + offset * scale));
    if (units[0].x > this.width + TAIL * scale + 90 || sleigh.alpha <= 0) {
      this.sleigh = null;
      this.nextSleigh = between(34, 55);
      this.onSleigh(null);
      return;
    }

    sleigh.bell -= dt;
    if (sleigh.bell <= 0) {
      sleigh.bell = sleigh.loop ? 0.16 : 0.34;
      const pan = clamp((units[2].x / this.width) * 2 - 1, -1, 1);
      sound.sleighBells(0.5 * (1 - 0.5 * Math.abs(pan)), pan);
    }

    context.save();
    context.lineJoin = context.lineCap = "round";
    context.globalAlpha = sleigh.alpha;

    // A ribbon of stardust along the path just flown.
    context.lineCap = "butt"; // round caps would show as beads where segments overlap
    for (let band = 0; band < RIBBON.length; band++) {
      context.beginPath();
      for (let i = band * 5; i <= band * 5 + 5; i++) {
        const { x, y } = this.flight(sleigh.at - (26 + i * 15) * scale);
        context.lineTo(x, y + 14 * scale);
      }
      const { glow, core, taper } = RIBBON[band];
      context.lineWidth = 13 * scale * taper;
      context.strokeStyle = glow;
      context.stroke();
      context.lineWidth = 3 * scale * taper;
      context.strokeStyle = core;
      context.stroke();
    }
    if (Math.random() < dt * (sleigh.loop ? 110 : 42)) {
      this.add({
        kind: "glint", x: units[0].x - 24 * scale, y: units[0].y + between(-6, 22) * scale, vx: between(-60, -10), vy: between(-8, 26),
        size: between(2, 7), life: between(0.8, 2.2), gravity: 14, drag: 0.6, color: GLINT_COLORS[Math.floor(Math.random() * 4)],
      });
    }

    context.lineCap = "round";

    // Reins run from Santa's hand over every back.
    const place = ({ x, y, angle }, dx, dy) => {
      const cos = Math.cos(angle) * scale;
      const sin = Math.sin(angle) * scale;
      return [x + dx * cos - dy * sin, y + dx * sin + dy * cos];
    };
    context.strokeStyle = "rgba(255,226,166,.75)";
    context.lineWidth = Math.max(0.8, 1.1 * scale);
    context.beginPath();
    context.moveTo(...place(units[0], 23, -14));
    units.slice(1).forEach((unit) => {
      context.quadraticCurveTo(...place(unit, -28, -3), ...place(unit, 4, -8));
    });
    context.stroke();

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    units.forEach(({ x, y, angle }, index) => {
      const cos = Math.cos(angle) * scale;
      const sin = Math.sin(angle) * scale;
      const gallop = this.time * (sleigh.loop ? 17 : 10.5) - index * 1.1 + TURN * 2;
      const bob = index ? Math.sin(gallop) * 1.8 * scale : 0;
      context.setTransform(cos, sin, -sin, cos, x, y + bob);
      this.drawPose(index ? Math.floor(((gallop % TURN) / TURN) * STRIDES) : STRIDES);
      if (index === TEAM) this.drawNose();
      if (!index) {
        this.star(-35, -20, 6, 0);
        this.star(36, -15, 6, 2);
      }
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    });
    context.restore();
    // Nothing left to catch once it is looping.
    if (sleigh.loop || blocked) this.onSleigh(null);
    else this.onSleigh({ x: minX - 42 * scale, y: (minY + maxY) / 2 - 70 * scale, width: (SLEIGH_LENGTH + 84) * scale, height: 124 * scale });
  }

  catchSleigh(x, y) {
    const { sleigh } = this;
    if (!sleigh || sleigh.loop) return;
    // The leader pulls up into a loop and everyone follows it round.
    const start = sleigh.at + (SLEIGH_LENGTH + 24) * sleigh.scale;
    const { y: level } = this.flight(start);
    sleigh.loop = { start, radius: clamp((level - 70) / 2, 46, 120 * sleigh.scale) };
    this.gifts(x, y);
  }

  /* ----------------------------------------------------------------- loop */

  tick(now) {
    this.frame = requestAnimationFrame(this.tick);
    // Twice a 60 Hz screen's rate shows nothing extra in falling snow.
    if (this.last && now - this.last < 9.5) return;
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 0.016;
    if (this.last) this.adapt(dt);
    this.last = now;
    this.time += dt;

    // Measure once the page rests, not while it scrolls.
    const { scrollY } = this;
    const delta = scrollY - this.seenY;
    this.seenY = scrollY;
    this.rest -= dt;
    if (delta) {
      this.settling = true;
      this.rest = Math.max(this.rest, 0.12);
    } else if (this.rest <= 0 && (this.dirty || this.settling)) {
      this.dirty = this.settling = false;
      this.rest = 0.4;
      this.findLedges();
    }

    const { context, pointer } = this;
    const scrolled = clamp(delta, -160, 160);
    const calm = Math.exp(-dt * 7);
    pointer.vx *= calm;
    pointer.vy *= calm;

    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, this.width, this.height);

    const wind = 16 * Math.sin(this.time * 0.21) + 11 * Math.sin(this.time * 0.57 + 2);
    const settle = Math.exp(-dt * 1.9);
    const veiling = 1 - Math.exp(-dt * 11);
    const speed = Math.hypot(pointer.vx, pointer.vy);
    let turn = (this.beat = (this.beat + 1) % 4);
    for (const flake of this.flakes) {
      if (speed > 40) {
        const dx = flake.x - pointer.x;
        const dy = flake.y - pointer.y;
        const distance = dx * dx + dy * dy;
        if (distance < 19600) {
          const pull = (1 - distance / 19600) * dt * 3.4;
          flake.vx += pointer.vx * pull;
          flake.vy += pointer.vy * pull;
        }
      }
      flake.vx *= settle;
      flake.vy *= settle;
      flake.x += (flake.vx + wind * (0.4 + flake.depth) + Math.sin(this.time * 1.1 + flake.phase) * 13) * dt;
      flake.y += (flake.vy + flake.fall) * dt - scrolled * (0.1 + flake.depth * 0.42);
      if (flake.y > this.height + 14) this.flake(flake);
      else if (flake.y < -80) flake.y = this.height + 8;
      if (flake.x < -50) flake.x = this.width + 45;
      else if (flake.x > this.width + 50) flake.x = -45;
      const { x } = flake;
      // Each flake looks at what it is passing over every fourth frame.
      if (turn++ % 4 === 0) {
        flake.over = 1;
        for (const box of this.quiet) {
          const y = box.fixed ? flake.y : flake.y + scrollY;
          if (box.veil < flake.over && x > box.left && x < box.right && y > box.top && y < box.bottom) flake.over = box.veil;
        }
      }
      flake.veil += (flake.over - flake.veil) * veiling;
      if (flake.veil < 0.02) continue;
      context.globalAlpha = flake.alpha * flake.veil;
      if (flake.crystal) {
        const angle = this.time * 0.5 + flake.phase * 3;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const size = flake.size * 1.7;
        context.setTransform(cos, sin, -sin, cos, x, flake.y);
        context.drawImage(this.crystal, -size / 2, -size / 2, size, size);
      } else {
        context.drawImage(this.flakeSprite, x - flake.size / 2, flake.y - flake.size / 2, flake.size, flake.size);
      }
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = 1;

    // While a venture is open the 3D stage covers the page: nothing piles up on it.
    if (!this.reading.length) for (const ledge of this.ledges) this.drawLedge(ledge, dt);
    pointer.lastX = pointer.x;
    pointer.lastY = pointer.y;
    this.drawSleigh(dt);
    this.drawParticles(dt);
  }
}
