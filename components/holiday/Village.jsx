"use client";

// The snowed-in village at the foot of the page. Shake the trees, switch the
// cabin lights, ring the church, relight the tree, bother the snowman, throw
// snowballs at the hill.
//
// Six stacked SVGs share one viewBox so they can slide against each other for
// depth. All geometry is seeded and built once per module, so the server and
// the browser always agree on it.
import { useEffect, useRef, useState } from "react";
import { snow } from "@/lib/holiday/snow";
import { sound } from "@/lib/holiday/sound";
import { mulberry32 } from "@/lib/scene/timeline";

const WIDTH = 1600;
const HEIGHT = 480;
const EDGE = 90; // drawn past both sides so parallax never shows a seam
const f = (value) => value.toFixed(1);
const panOf = (event) => (event.clientX / window.innerWidth) * 2 - 1;
const range = (length) => Array.from({ length }, (_, i) => i);
const random = mulberry32(1984);
const between = (min, max) => min + random() * (max - min);

/** Restarts a one-shot CSS animation. */
function replay(node, name) {
  node.classList.remove(name);
  void node.getBoundingClientRect();
  node.classList.add(name);
}

/** Snow line of the two walkable hills. */
const back = (x) => 344 + 12 * Math.sin(x * 0.0052 + 0.6) + 5 * Math.sin(x * 0.013);
const front = (x) => 412 + 12 * Math.sin(x * 0.0043 + 2.4) + 5 * Math.sin(x * 0.011 + 1);

/** Midpoint-smoothed curve through the points. */
function smooth(points) {
  let d = "";
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    d += `Q${f(x)} ${f(y)} ${f((x + nx) / 2)} ${f((y + ny) / 2)}`;
  }
  const [x, y] = points[points.length - 1];
  return `${d}L${f(x)} ${f(y)}`;
}

function hill(line) {
  const points = range(48)
    .map((i) => -EDGE + (i / 47) * (WIDTH + EDGE * 2))
    .map((x) => [x, line(x)]);
  // Runs on well below the frame: phones show some of it under the floating nav.
  const floor = HEIGHT + 240;
  return `M${-EDGE} ${floor}L${f(points[0][0])} ${f(points[0][1])}${smooth(points)}V${floor}Z`;
}

/* ------------------------------------------------------------------- pines */

const TIERS = 7;

/** One pine, 100 units tall, standing on the origin. */
function growPine() {
  const boughs = [];
  const shade = [];
  const lit = [];
  const dim = [];
  const tiers = [];
  let previous = null;
  for (let i = 0; i < TIERS; i++) {
    const t = i / (TIERS - 1);
    const top = -100 + t * 70;
    const bottom = -84 + t * 74;
    const right = (6.5 + 21 * t ** 0.85) * between(0.92, 1.1);
    const left = (6.5 + 21 * t ** 0.85) * between(0.92, 1.1);
    // The upper edge of a bough: steep at the trunk, sweeping out to the tip.
    const edge = (half, u) => [2 * u * (1 - u) * half * 0.34 + u * u * half, (1 - u) ** 2 * top + 2 * u * (1 - u) * (top + (bottom - top) * 0.78) + u * u * bottom];
    const fronds = [];
    const count = 5 + Math.round(t * 4);
    for (let k = 0; k <= count * 2; k++) {
      const u = 1 - k / count; // right tip (1) to left tip (-1)
      const x = u > 0 ? u * right : u * left;
      const droop = 3.6 * (1 - u * u);
      fronds.push([x, bottom + droop + (k % 2 ? between(1.4, 3.4) : -0.8) * (0.4 + 0.6 * t)]);
    }
    boughs.push(
      `M0 ${f(top)}Q${f(right * 0.34)} ${f(top + (bottom - top) * 0.78)} ${f(right)} ${f(bottom)}L${fronds.map(([x, y]) => `${f(x)} ${f(y)}`).join("L")}L${f(-left)} ${f(bottom)}Q${f(-left * 0.34)} ${f(top + (bottom - top) * 0.78)} 0 ${f(top)}Z`,
    );
    if (previous) {
      // Shadow the bough above throws on this one.
      const upper = previous.fronds.map(([x, y]) => `${f(x)} ${f(y - 1)}`);
      const lower = previous.fronds.map(([x, y]) => `${f(x * 0.96)} ${f(y + 3.4)}`).reverse();
      shade.push(`M${upper.join("L")}L${lower.join("L")}Z`);
    }
    // Snow lies on the shoulder that sticks out from under the bough above.
    for (const side of [1, -1]) {
      const half = side > 0 ? right : left;
      let start = 0;
      while (previous && start < 0.9 && edge(half, start)[1] < previous.bottom + 0.5) start += 0.04;
      const upper = range(6).map((k) => edge(half, start + (1 - start) * (k / 5) * 0.99));
      const under = upper
        .map(([x, y], k) => {
          const u = k / 5;
          const depth = i ? 4.6 * Math.sin(Math.PI * (0.16 + 0.84 * u)) ** 0.7 + between(-0.7, 1.1) : 3.4 + between(0, 2);
          return [Math.max(0, x - 1.2 * u), y + Math.max(0.4, depth * (0.75 + 0.35 * t))];
        })
        .reverse();
      const points = [...upper.map(([x, y]) => [x, y - 0.9]), ...under].map(([x, y]) => [x * side, y]);
      (side > 0 ? lit : dim).push(`M${f(points[0][0])} ${f(points[0][1])}${smooth(points)}Z`);
    }
    previous = { bottom, fronds };
    tiers.push({ bottom, left, right });
  }
  return { boughs: boughs.join(""), shade: shade.join(""), lit: lit.join(""), dim: dim.join(""), tiers };
}

const PINES = range(5).map(growPine);
const plant = (line, sink, min, max) => (x, i) => ({ x, y: line(x) + sink, scale: between(min, max) / 100, kind: i % PINES.length, flip: x > 900 ? -1 : 1 });
const MID = [-40, 8, 64, 118, 208, 252, 424, 462, 500, 716, 750, 876, 912, 1128, 1160, 1330, 1378, 1540, 1590, 1640].map(plant(back, 7, 66, 112));
const NEAR = [-30, 66, 284, 1374, 1572, 1652]
  .map(plant(front, 14, 150, 214))
  .concat([490, 1112].map(plant(front, 10, 88, 112)));

/** Distant forest as one jagged silhouette. */
function forest(base, count, min, max) {
  const trees = range(count).map((i) => {
    const x = -EDGE + ((i + random() * 0.8) / count) * (WIDTH + EDGE * 2);
    const h = between(min, max);
    const w = h * 0.17;
    const y = base(x);
    const tiers = range(4).map((k) => `${f(w * (0.34 + k * 0.2))} ${f(y - h * (0.76 - k * 0.2))}L${f(w * (0.2 + k * 0.17))} ${f(y - h * (0.78 - k * 0.2))}`);
    const right = tiers.map((pair) => pair.split("L").map((point) => point.split(" ")).map(([dx, py]) => `${f(x + Number(dx))} ${py}`).join("L"));
    const leftSide = tiers.map((pair) => pair.split("L").map((point) => point.split(" ")).reverse().map(([dx, py]) => `${f(x - Number(dx))} ${py}`).join("L")).reverse();
    return `M${f(x)} ${f(y - h)}L${right.join("L")}L${f(x + w)} ${f(y)}H${f(x - w)}L${leftSide.join("L")}Z`;
  });
  return `${trees.join("")}M${-EDGE} ${f(base(0) - 12)}H${WIDTH + EDGE}V${HEIGHT}H${-EDGE}Z`;
}
const FOREST_FAR = forest((x) => 322 + 8 * Math.sin(x * 0.006), 86, 26, 58);
const FOREST_NEAR = forest((x) => 338 + 7 * Math.sin(x * 0.008 + 2), 62, 34, 78);

/* --------------------------------------------------------------- mountains */

/** A peak with its moonlit face split off along a jagged ridge. */
function peak(x, y, width, base) {
  const left = x - width * between(0.46, 0.56);
  const right = x + width * between(0.46, 0.56);
  const ridge = range(5).map((i) => [x + width * (0.02 + i * 0.035) * (i % 2 ? -0.7 : 1.3) - i * 3, y + ((base - y) * (i + 0.7)) / 5]);
  const flank = (to, k) => [x + (to - x) * k, y + (base - y) * k];
  const roughen = (to) => [0.22, 0.4, 0.58, 0.78].map((k, i) => [flank(to, k)[0], flank(to, k)[1] + (i % 2 ? 7 : -6)]);
  const join = (points) => points.map(([px, py]) => `${f(px)} ${f(py)}`).join("L");
  const l = roughen(left);
  const r = roughen(right);
  // Snow line: runs down each flank, then back across in teeth.
  const cap = (base - y) * 0.46;
  const teeth = (to, side) =>
    range(5).map((i) => {
      const k = 1 - i / 5;
      return [x + (to - x) * 0.46 * k * (i ? 0.94 : 1), y + cap * (i % 2 ? 0.5 + 0.2 * k : 0.92 + 0.08 * k) + side * i];
    });
  return {
    body: `M${f(x)} ${f(y)}L${join(r)}L${f(right)} ${base}H${f(left)}L${join([...l].reverse())}Z`,
    lit: `M${f(x)} ${f(y)}L${join(r)}L${f(right)} ${base}H${f(ridge[4][0])}L${join([...ridge].reverse())}Z`,
    snowLit: `M${f(x)} ${f(y)}L${join(r.slice(0, 2))}L${join(teeth(right, 1))}L${f(ridge[1][0])} ${f(ridge[1][1])}L${f(ridge[0][0])} ${f(ridge[0][1])}Z`,
    snowDim: `M${f(x)} ${f(y)}L${join(l.slice(0, 2))}L${join(teeth(left, -1))}L${f(ridge[1][0])} ${f(ridge[1][1])}L${f(ridge[0][0])} ${f(ridge[0][1])}Z`,
  };
}
const PEAKS = [
  [60, 196, 380], [560, 210, 400], [1180, 204, 420], [1650, 190, 380],
  [300, 150, 440], [860, 232, 380], [1400, 142, 460],
].map(([x, y, w]) => peak(x, y, w, 340));

const STARS = range(90)
  .map(() => `M${f(between(-60, WIDTH + 60))} ${f(between(30, 230))}h.01`)
  .join("");

/* --------------------------------------------------------------- buildings */

let windowCount = 0;
const cabin = (x, w, h, roof, depth, windows, door) => ({
  x, w, h, roof, depth, door,
  windows: windows.map((left) => ({ x: left, id: windowCount++ })),
  ground: back(x + w / 2) + 13,
});
const CABINS = [
  cabin(150, 60, 32, 32, 36, [11], 36),
  cabin(322, 80, 38, 42, 48, [9, 57], 33),
  cabin(532, 84, 41, 45, 54, [10, 60], 35),
  cabin(1186, 86, 41, 46, 52, [10, 62], 36),
  cabin(1424, 66, 34, 36, 42, [11], 40),
];
const BULBS = ["#ff5964", "#ffc857", "#4fdc9a", "#6db9ff", "#ff93c5"];
const THEMES = [BULBS, ["#ffe2a0", "#ffc857", "#fff3d2"], ["#dff1ff", "#8fd0ff", "#ffffff", "#b9a7ff"]];

/** Fairy lights along a gable, in page units. */
const gableLights = ({ x, w, h, roof, ground }) => {
  const apex = -h - roof - 4;
  const eave = -h + (9 * roof) / (w / 2) - 4;
  return range(9).map((i) => {
    const u = (i / 8) * 2 - 1;
    return { x: x + w / 2 + u * (w / 2 + 6), y: ground + apex + Math.abs(u) * (eave - apex) + 12 + (i % 2) * 1.6, color: BULBS[(i + x) % 5] };
  });
};
const GABLE_LIGHTS = CABINS.flatMap(gableLights);
/** Bulbs blink in three groups: three moving parts rather than one per bulb. */
const twinkling = (items, draw) =>
  range(3).map((group) => (
    <g key={group} className="twinkle" style={{ "--delay": `${-group * 0.7}s` }}>
      {items.map((item, i) => (i % 3 === group ? draw(item, i) : null))}
    </g>
  ));

function Cabin({ house, lights, toggle }) {
  const { w, h, roof, depth, door, windows } = house;
  const rise = depth * 0.17; // how far the side wall climbs as it recedes
  const over = 9;
  const slope = roof / (w / 2);
  const eave = -h + over * slope - 4;
  const apex = -h - roof - 4;
  const lit = lights[windows[0].id];
  const lip = range(4)
    .map((i) => `q${f(-depth / 8)} ${f(5 + (i % 2) * 3 + rise / 8)} ${f(-depth / 4)} ${f(rise / 4)}`)
    .join("");
  const all = (event) => toggle(windows.map(({ id }) => id), !windows.some(({ id }) => lights[id]), event);
  return (
    <g transform={`translate(${house.x} ${f(house.ground)})`}>
      <ellipse cx={f(w / 2 + depth / 2)} cy="3" rx={f(w * 0.95)} ry="8" fill="#20406a" opacity=".55" />
      <g className="village-prop" onClick={all}>
        <path d={`M${w} 5V${-h - 2}L${w + depth} ${f(-h - rise)}V${f(5 - rise)}Z`} fill="url(#v-wall-side)" />
        <path d={`M${w} ${-h + 10}l${depth} ${f(-rise)}M${w} ${-h + 20}l${depth} ${f(-rise)}M${w} ${-h + 30}l${depth} ${f(-rise)}`} stroke="#120c10" strokeWidth="1.2" opacity=".7" />
        <path d={`M0 5V${-h}L${w / 2} ${f(-h - roof)}L${w} ${-h}V5Z`} fill="url(#v-wall)" />
        <path d={range(Math.floor((h + roof * 0.5) / 8)).map((i) => {
          const y = -5 - i * 8;
          const inset = Math.max(0, (-h - y) / slope);
          return `M${f(inset)} ${y}H${f(w - inset)}`;
        }).join("")} stroke="#1f110d" strokeWidth="1.3" opacity=".75" />
      </g>
      <g className={`village-lamp${lit ? " is-on" : ""}`}>
        <path d={`M${f(w + depth * 0.36)} ${f(-h + 11 - rise * 0.36)}l${f(depth * 0.3)} ${f(-rise * 0.3)}v14l${f(-depth * 0.3)} ${f(rise * 0.3)}Z`} className="window-pane" />
        <path d={`M${f(w + depth * 0.51)} ${f(-h + 11 - rise * 0.51)}v14`} stroke="#1f110d" strokeWidth="1.3" />
      </g>
      <path d={`M${door} 5v-21q0 -7 7.500 -7t7.500 7v21z`} fill="#6d1a22" stroke="#1f110d" strokeWidth="1.4" />
      <circle cx={door + 7.5} cy="-13" r="3.600" fill="none" stroke="#3f9b67" strokeWidth="2.2" />
      <circle cx={door + 7.5} cy="-9.500" r="1.300" fill="#ff5964" />
      {/* Roof: the receding slope, then the thick snow along the gable. */}
      <path d={`M${w / 2} ${f(apex)}L${f(w / 2 + depth)} ${f(apex - rise)}Q${f(w / 2 + depth + 5)} ${f(apex - rise)} ${f(w / 2 + depth + 9)} ${f(apex - rise + 7)}L${f(w + over + depth)} ${f(eave - rise + 2)}${lip}L${w + over} ${f(eave + 2)}Z`} fill="url(#v-roof)" />
      <path d={`M${f(-over + 3)} ${f(eave + 7)}L${w / 2} ${f(apex + 9)}L${f(w + over - 3)} ${f(eave + 7)}`} fill="none" stroke="#1f110d" strokeWidth="4" />
      <path d={`M${-over} ${f(eave + 1)}L${f(w / 2 - 4)} ${f(apex - 1)}Q${w / 2} ${f(apex - 5)} ${f(w / 2 + 4)} ${f(apex - 1)}L${w + over} ${f(eave + 1)}`} fill="none" stroke="#f4f9ff" strokeWidth="8.500" strokeLinecap="round" strokeLinejoin="round" />
      <g transform={`translate(${f(w / 2 + depth * 0.62)} ${f(apex - rise * 0.62 + 12)})`}>
        <path d="M0 -21h11v26l-11 -7z" fill="#5a3430" />
        <path d="M7 -21h4v26l-4 -2.500z" fill="#33201f" />
        <rect x="-2" y="-25" width="15" height="6" rx="3" fill="#f4f9ff" />
      </g>
      {windows.map(({ x, id }) => (
        <g key={id} className={`village-prop village-window${lights[id] ? " is-on" : ""}`} onClick={(event) => toggle([id], !lights[id], event)}>
          <ellipse className="window-glow" cx={x + 8} cy="13" rx="30" ry="9" fill="url(#v-pool)" />
          <circle className="window-glow" cx={x + 8} cy="-18" r="40" fill="url(#v-glow)" />
          <rect x={x - 6} y="-34" width="28" height="34" fill="transparent" />
          <rect className="window-pane" x={x} y="-27" width="16" height="17" rx="1.500" />
          <path d={`M${x + 8} -27v17M${x} -19h16`} stroke="#2b1711" strokeWidth="1.5" />
          <rect x={x - 2.5} y="-11" width="21" height="4" rx="2" fill="#eaf3ff" />
        </g>
      ))}
    </g>
  );
}

/* ------------------------------------------------------------------- scene */

function Pine({ tree, near }) {
  const shake = (event) => {
    const node = event.currentTarget;
    const rect = node.getBoundingClientRect();
    replay(node, "is-shaking"); // its snow falls off, then slowly settles again
    snow.burst(rect.left + rect.width / 2, rect.top + rect.height * 0.35, { count: near ? 34 : 16, power: near ? 0.6 : 0.36, glints: false });
    sound.shake(panOf(event));
  };
  const href = `#v-pine-${tree.kind}`;
  return (
    <g transform={`translate(${tree.x} ${f(tree.y)}) scale(${(tree.scale * tree.flip).toFixed(3)} ${tree.scale.toFixed(3)})`}>
      <ellipse cx="0" cy="0" rx="25" ry="4" fill="#27486f" opacity={near ? 0.34 : 0.5} />
      <g className={`village-prop village-pine${near ? " is-near" : ""}`} onPointerEnter={(event) => event.pointerType !== "touch" && shake(event)} onClick={shake}>
        <use href={href} />
        <use href={`${href}-snow`} className="pine-snow" />
      </g>
    </g>
  );
}

function VillageTree() {
  const [theme, setTheme] = useState(0);
  const colors = THEMES[theme];
  const relight = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setTheme((theme + 1) % THEMES.length);
    snow.glints(rect.left + rect.width / 2, rect.top + rect.height * 0.12, 26);
    sound.crystal();
  };
  return (
    <g transform={`translate(806 ${f(front(806) + 9)}) scale(1.72)`}>
      <ellipse cx="0" cy="0" rx="72" ry="13" fill="url(#v-pool)" />
      <circle cx="0" cy="-48" r="74" fill="url(#v-glow)" opacity=".55" />
      <g className="village-prop village-pine is-near" onClick={relight}>
        <use href="#v-pine-0" />
        <use href="#v-pine-0-snow" className="pine-snow" opacity=".8" />
        {TREE_GARLANDS.map((d) => (
          <path key={d} d={d} fill="none" stroke="#ffe0a0" strokeWidth=".5" opacity=".65" />
        ))}
        {twinkling(TREE_BULBS, ([x, y], i) => (
          <g key={i} fill={colors[(i + (i % 3 ? 1 : 0)) % colors.length]}>
            <circle cx={f(x)} cy={f(y)} r="3.600" opacity=".28" />
            <circle cx={f(x)} cy={f(y)} r="1.500" />
          </g>
        ))}
        <circle cx="0" cy="-101" r="17" fill="url(#v-glow)" />
        <path d="M0 -110L2.300 -104L8.600 -103.600L3.700 -99.600L5.400 -93.400L0 -97L-5.400 -93.400L-3.700 -99.600L-8.600 -103.600L-2.300 -104Z" fill="#fff0c0" />
      </g>
      {PRESENTS.map(([x, y, w, h, paper, ribbon]) => (
        <g key={x} transform={`translate(${x} ${y})`} fill={ribbon}>
          <rect y={-h} width={w} height={h} rx=".8" fill={paper} />
          <rect y={-h * 0.45} width={w} height={h * 0.45} fill="#03101a" opacity=".16" />
          <rect x={w * 0.42} y={-h} width={w * 0.16} height={h} />
          <path d={`M${w / 2} ${-h}q-5 -5 -5 -1.500t5 1.500q5 -5 5 -1.500t-5 1.500`} fill="none" stroke={ribbon} strokeWidth="1.200" />
        </g>
      ))}
    </g>
  );
}
/** Presents around the foot of the tree: x, y, width, height, paper, ribbon. */
const PRESENTS = [
  [-33, -1, 13, 9, "#3f79e8", "#eaf3ff"],
  [-22, 3, 10, 13, "#d8283c", "#ffe2a0"],
  [12, 3, 15, 10, "#e7b94e", "#8c1f2f"],
  [27, 0, 10, 8, "#1f8f5f", "#ffe2a0"],
];
/** Somebody walked in from the right to build the snowman. */
const FOOTPRINTS = range(19).map((i) => [738 + i * 27, front(738 + i * 27) + 24 + 12 * Math.sin(i * 0.42) + (i % 2) * 6 + i * 0.6]);
const TREE_GARLANDS = [];
const TREE_BULBS = [];
PINES[0].tiers.slice(1).forEach(({ bottom, left, right }, i) => {
  const sag = 4;
  TREE_GARLANDS.push(`M${f(-left * 0.8)} ${f(bottom - 1.5)}Q0 ${f(bottom + sag * 2 - 1.5)} ${f(right * 0.8)} ${f(bottom - 1.5)}`);
  const count = 2 + Math.round(i * 0.9);
  for (let k = 0; k <= count; k++) {
    const u = (k / count) * 2 - 1;
    TREE_BULBS.push([u * 0.8 * (u < 0 ? left : right), bottom - 0.4 + sag * (1 - u * u)]);
  }
});

function Church() {
  const ring = (event) => {
    replay(event.currentTarget, "is-tolling");
    sound.gong();
    const rect = event.currentTarget.getBoundingClientRect();
    snow.burst(rect.left + rect.width * 0.3, rect.top + rect.height * 0.2, { count: 14, power: 0.4 });
  };
  return (
    <g className="village-prop church" transform={`translate(972 ${f(back(1000) + 11)})`} onClick={ring}>
      <ellipse cx="46" cy="3" rx="74" ry="8" fill="#20406a" opacity=".55" />
      <path d="M30 5V-44L104 -52V-4Z" fill="url(#v-stone-side)" />
      <path d="M28 -84L46 -48L108 -47L92 -88Q90 -91 86 -91Z" fill="url(#v-roof)" />
      <path d="M46 -48q5 7 10 .5q6 7 12 0q5 6 11 0q6 7 12 0q5 5 17 -.5" fill="#dcebfa" />
      {[52, 70, 88].map((x) => (
        <path key={x} d={`M${x} ${f(-10 - (x - 52) * 0.1)}v-15q3.500 -8 7 0v14.300z`} className="window-pane is-lit" />
      ))}
      <path d="M0 5V-98H34V5Z" fill="url(#v-stone)" />
      <path d="M0 -62H34M0 -98H34" stroke="#c9dcf2" strokeWidth="3" />
      <path d="M17 -168L-7 -97q5 5 9 0q4 5 8 .5q4 4 7 .5z" fill="#9dbbde" />
      <path d="M17 -168L41 -97q-5 5 -9 0q-4 5 -8 .5q-4 4 -7 .5z" fill="#f1f7ff" />
      <path d="M17 -166v-15M12 -175.500h10" stroke="#ffd98a" strokeWidth="2.200" strokeLinecap="round" />
      <path d="M8 -68v-14q9 -13 18 0v14z" fill="#0e1828" />
      <path className="church-bell" d="M17 -86q6 1 6 8l2.500 5h-17l2.500 -5q0 -7 6 -8z" fill="#ffcf73" />
      <circle cx="17" cy="-40" r="26" fill="url(#v-glow)" />
      <circle cx="17" cy="-42" r="7.500" className="window-pane is-lit" stroke="#22344f" strokeWidth="1.500" />
      <path d="M17 -49.500v15M9.500 -42h15M11.700 -47.300l10.600 10.600M22.300 -47.300l-10.600 10.600" stroke="#22344f" strokeWidth="1" />
      <path d="M9 5v-17q8 -11 16 0V5z" fill="#4c2a1c" stroke="#22344f" strokeWidth="1.500" />
    </g>
  );
}

function Snowman({ faceRef }) {
  const hop = (event) => {
    replay(event.currentTarget, "is-hopping");
    const rect = event.currentTarget.getBoundingClientRect();
    sound.hover(panOf(event));
    sound.crunch(panOf(event), 1.4);
    snow.burst(rect.left + rect.width / 2, rect.bottom - 6, { count: 24, power: 0.6 });
  };
  return (
    <g transform={`translate(698 ${f(front(698) + 17)}) scale(1.06)`}>
      <ellipse cx="-6" cy="1" rx="36" ry="6" fill="#4a6c98" opacity=".5" />
      <g className="village-prop snowman" onClick={hop}>
        <path d="M-15 -52L-40 -68M-33 -63.500l-9 1.500M-33 -63.500l-1 -9M15 -52L39 -74M32 -67.500l9.500 .5M32 -67.500l-1 -9.500" stroke="#3a261c" strokeWidth="2.600" strokeLinecap="round" />
        <circle cx="0" cy="-21" r="24" fill="url(#v-ball)" />
        <circle cx="0" cy="-53" r="17.500" fill="url(#v-ball)" />
        <circle cx="0" cy="-78" r="13.500" fill="url(#v-ball)" />
        <path d="M-12.500 -69q12.500 8 25 0l1.500 6.500q-3 2.500 -6 3.500l5 18l-9 2.500l-5 -19.500q-7 .5 -13 -4.500z" fill="#d8283c" />
        <path d="M8.800 -53l8.200 -2.200M10.500 -46.500l8.200 -2.200" stroke="#ffd9d2" strokeWidth="1.800" />
        <g ref={faceRef}>
          <circle cx="-4.600" cy="-81" r="1.900" fill="#1c2430" />
          <circle cx="5" cy="-81" r="1.900" fill="#1c2430" />
          <path d="M-5.500 -73.500q5.500 3.800 11 0" fill="none" stroke="#1c2430" strokeWidth="1.500" strokeLinecap="round" strokeDasharray=".1 2.700" />
          <path d="M0 -79.500L16 -76L0 -75Z" fill="#ff8a34" />
        </g>
        <g className="snowman-hat">
          <path d="M-10 -90.500L-8.500 -110q8.500 -3 17 0L10 -90.500z" fill="#1a2230" />
          <path d="M-9.900 -91.500L-9.400 -97q9.400 2.600 18.800 0l.5 5.500z" fill="#d8283c" />
          <path d="M-17 -90q17 6 34 0q1 -3.500 -2 -3.500q-15 4 -30 0q-3 0 -2 3.500z" fill="#111824" />
          <path d="M-8.300 -110q8.300 -5 16.600 0q-8 3.500 -16.600 0z" fill="#f4f9ff" />
        </g>
        <circle cx="1" cy="-49" r="1.900" fill="#1c2430" />
        <circle cx="1" cy="-33" r="1.900" fill="#1c2430" />
        <circle cx="1" cy="-23" r="1.900" fill="#1c2430" />
      </g>
    </g>
  );
}

const Lamp = ({ x }) => (
  <g transform={`translate(${x} ${f(front(x) + 8)})`}>
    <ellipse cx="0" cy="3" rx="46" ry="9" fill="url(#v-pool)" />
    <path d="M0 2V-56M-5 2h10" stroke="#18222f" strokeWidth="3" strokeLinecap="round" />
    <path d="M-6 -57L-8 -72H8L6 -57Z" fill="#ffe2a0" stroke="#18222f" strokeWidth="1.800" />
    <path d="M-10 -72Q0 -86 10 -72Z" fill="#f4f9ff" />
    <circle cx="0" cy="-65" r="38" fill="url(#v-glow)" />
  </g>
);

/** The night train. Runs behind the hill, so the drifts hide its wheels. */
function Train() {
  const whistle = (event) => {
    snow.burst(event.clientX, event.clientY, { count: 30, power: 0.6 });
    sound.station(4);
    sound.sleighBells(0.9, panOf(event), 4);
  };
  return (
    <g className="village-prop train" onClick={whistle}>
      <path d="M262 -16L430 -34V6L262 -8Z" fill="url(#v-beam)" />
      {[0, 1, 2, 3].map((car) => (
        <g key={car} transform={`translate(${car * 50} 0)`}>
          <rect x="0" y="-25" width="46" height="25" rx="3" fill={car % 2 ? "#1f5a49" : "#8c1f2f"} />
          <rect x="-1" y="-28.500" width="48" height="5" rx="2.500" fill="#e6f0fb" />
          <path d="M5 -18h8v8h-8zM16 -18h8v8h-8zM27 -18h8v8h-8zM38 -18h4v8h-4z" fill="#ffd27a" />
          <path d="M46 -3h5" stroke="#0c1420" strokeWidth="2.500" />
        </g>
      ))}
      <g transform="translate(200 0)">
        <path d="M0 0V-33H20V-22H50Q58 -22 58 -12V0Z" fill="#1b2738" />
        <path d="M-2 -36h25v5h-25z" fill="#e6f0fb" />
        <path d="M4 -28h12v9h-12z" fill="#ffd27a" />
        <path d="M41 -22v-10h-2.500v-4h11v4H47v10z" fill="#1b2738" />
        <path d="M22 -22h28" stroke="#c9a14f" strokeWidth="2" />
        <circle cx="59" cy="-12" r="3" fill="#fff0c0" />
        <circle cx="59" cy="-12" r="13" fill="url(#v-glow)" />
      </g>
      <g transform="translate(243 -40)">
        {range(3).map((i) => (
          <circle key={i} className="smoke is-train" r="8" fill="url(#v-smoke)" style={{ "--delay": `${(-i * 0.93).toFixed(2)}s` }} />
        ))}
      </g>
    </g>
  );
}

/** One plane of the scene; `depth` is how far it slides with the pointer. */
const Layer = ({ depth, className = "", children }) => (
  <svg className={`village-layer ${className}`} data-depth={depth} style={{ "--depth": depth }} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="xMidYMax slice">
    {children}
  </svg>
);

/** Slides the layers against the pointer. Off screen, everything stands still. */
function useParallax(rootRef, faceRef) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const still = matchMedia("(prefers-reduced-motion: reduce), (hover: none)").matches;
    const layers = [...root.querySelectorAll(".village-layer")];
    let frame = 0;
    let target = 0;
    let current = 0;
    let look = [0, 0];
    const step = () => {
      current += (target - current) * 0.09;
      for (const layer of layers) layer.style.transform = `translate3d(${(current * -layer.dataset.depth * 26).toFixed(2)}px,0,0)`;
      faceRef.current?.setAttribute("transform", `translate(${look[0].toFixed(2)} ${look[1].toFixed(2)})`);
      frame = Math.abs(target - current) > 0.002 ? requestAnimationFrame(step) : 0;
    };
    const onMove = (event) => {
      target = (event.clientX / innerWidth) * 2 - 1;
      // The snowman keeps an eye on the pointer.
      const face = faceRef.current?.getBoundingClientRect();
      if (face) {
        const dx = event.clientX - face.left - face.width / 2;
        const dy = event.clientY - face.top - face.height / 2;
        const distance = Math.hypot(dx, dy) + 60;
        look = [(dx / distance) * 3.6, (dy / distance) * 2.6];
      }
      frame ||= requestAnimationFrame(step);
    };
    const observer = new IntersectionObserver(([entry]) => {
      window.removeEventListener("pointermove", onMove);
      root.classList.toggle("is-asleep", !entry.isIntersecting);
      if (entry.isIntersecting && !still) window.addEventListener("pointermove", onMove, { passive: true });
    });
    observer.observe(root);
    return () => {
      observer.disconnect();
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(frame);
    };
  }, [rootRef, faceRef]);
}

export function Village() {
  const rootRef = useRef(null);
  const faceRef = useRef(null);
  const [lights, setLights] = useState(() => range(windowCount).map((id) => id !== 3));
  useParallax(rootRef, faceRef);

  const toggle = (ids, on, event) => {
    sound.switch(on, panOf(event));
    setLights((current) => current.map((value, id) => (ids.includes(id) ? on : value)));
  };
  const throwSnowball = (event) => {
    snow.burst(event.clientX, event.clientY, { count: 26, power: 0.6 });
    sound.crunch(panOf(event), 1.3);
  };

  return (
    <div className="village" ref={rootRef} aria-hidden="true">
      {/* The blur and the fade are baked into the drawing; only opacity moves. */}
      <Layer depth={0.12} className="village-aurora">
        <defs>
          <filter id="v-blur" x="-10%" y="-40%" width="120%" height="180%">
            <feGaussianBlur stdDeviation="17" />
          </filter>
          <linearGradient id="v-fade" x1="0" y1="0" x2="0" y2="1">
            <stop offset=".02" stopColor="#fff" stopOpacity="0" />
            <stop offset=".34" stopColor="#fff" />
          </linearGradient>
          <mask id="v-below-links" maskUnits="userSpaceOnUse" x="-200" y="0" width="2000" height={HEIGHT}>
            <rect x="-200" width="2000" height={HEIGHT} fill="url(#v-fade)" />
          </mask>
        </defs>
        <g mask="url(#v-below-links)">
          <path filter="url(#v-blur)" d="M-120 190C120 70 300 170 500 120S860 40 1080 110S1440 170 1720 60V-40C1440 40 1280 20 1080 -10S700 -50 500 10S140 10 -120 60Z" fill="url(#v-aurora)" />
          <path filter="url(#v-blur)" d="M-120 236C160 150 460 226 760 168S1240 110 1720 226V90C1300 10 980 70 760 80S300 60 -120 120Z" fill="url(#v-aurora-violet)" />
        </g>
      </Layer>

      <Layer depth={0.2}>
        <defs>
          <linearGradient id="v-aurora" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#3fe0b0" stopOpacity="0" />
            <stop offset=".72" stopColor="#3fe0b0" stopOpacity=".42" />
            <stop offset="1" stopColor="#7dffcf" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="v-aurora-violet" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#8d7bff" stopOpacity="0" />
            <stop offset=".7" stopColor="#6f8bff" stopOpacity=".34" />
            <stop offset="1" stopColor="#54e0c8" stopOpacity="0" />
          </linearGradient>
          <radialGradient id="v-halo">
            <stop offset="0" stopColor="#dcebff" stopOpacity=".5" />
            <stop offset=".3" stopColor="#a9c9f2" stopOpacity=".2" />
            <stop offset="1" stopColor="#8fb6e8" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="v-moon" cx=".62" cy=".36" r=".8">
            <stop offset="0" stopColor="#ffffff" />
            <stop offset=".6" stopColor="#e3edf8" />
            <stop offset="1" stopColor="#a9bfd9" />
          </radialGradient>
          <linearGradient id="v-peak" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#1f3a5e" />
            <stop offset="1" stopColor="#1b3557" />
          </linearGradient>
          <linearGradient id="v-peak-lit" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#5d84b4" />
            <stop offset="1" stopColor="#2a4b77" stopOpacity=".2" />
          </linearGradient>
          <linearGradient id="v-mist" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#7fa6d2" stopOpacity="0" />
            <stop offset="1" stopColor="#7fa6d2" stopOpacity=".5" />
          </linearGradient>
          <linearGradient id="v-back" gradientUnits="userSpaceOnUse" x1="0" y1="326" x2="0" y2="440">
            <stop offset="0" stopColor="#a4c1e2" />
            <stop offset="1" stopColor="#456a99" />
          </linearGradient>
          <linearGradient id="v-front" gradientUnits="userSpaceOnUse" x1="0" y1="396" x2="0" y2="480">
            <stop offset="0" stopColor="#f2f8ff" />
            <stop offset=".35" stopColor="#cfe0f3" />
            <stop offset="1" stopColor="#8fafd3" />
          </linearGradient>
          <linearGradient id="v-pine" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#0f2c39" />
            <stop offset="1" stopColor="#23585a" />
          </linearGradient>
          <linearGradient id="v-pine-near" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#071d22" />
            <stop offset="1" stopColor="#174a41" />
          </linearGradient>
          <linearGradient id="v-wall" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#4a2a20" />
            <stop offset="1" stopColor="#6b3d28" />
          </linearGradient>
          <linearGradient id="v-wall-side" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#2c1a1a" />
            <stop offset="1" stopColor="#3a2a33" />
          </linearGradient>
          <linearGradient id="v-stone" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#4d6484" />
            <stop offset="1" stopColor="#7d97b8" />
          </linearGradient>
          <linearGradient id="v-stone-side" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#3b5070" />
            <stop offset="1" stopColor="#4c6485" />
          </linearGradient>
          <linearGradient id="v-roof" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#eaf3ff" />
            <stop offset="1" stopColor="#a5c1e1" />
          </linearGradient>
          <radialGradient id="v-ball" cx=".64" cy=".32" r=".78">
            <stop offset="0" stopColor="#ffffff" />
            <stop offset=".55" stopColor="#eef5fd" />
            <stop offset="1" stopColor="#9bb8da" />
          </radialGradient>
          <radialGradient id="v-glow">
            <stop offset="0" stopColor="#ffc569" stopOpacity=".55" />
            <stop offset=".4" stopColor="#ffb040" stopOpacity=".18" />
            <stop offset="1" stopColor="#ffb040" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="v-pool">
            <stop offset="0" stopColor="#ffcf85" stopOpacity=".85" />
            <stop offset="1" stopColor="#ffc06a" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="v-smoke">
            <stop offset="0" stopColor="#d5e3f3" stopOpacity=".7" />
            <stop offset="1" stopColor="#d5e3f3" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="v-beam">
            <stop offset="0" stopColor="#ffe6ae" stopOpacity=".6" />
            <stop offset="1" stopColor="#ffe6ae" stopOpacity="0" />
          </linearGradient>
          {PINES.map((pine, i) => (
            <g key={i} id={`v-pine-${i}`}>
              <path d="M-2 -12h4v13h-4z" fill="#2a1a16" />
              <path d={pine.boughs} />
              <path d={pine.shade} fill="#03101a" opacity=".42" />
            </g>
          ))}
          {PINES.map((pine, i) => (
            <g key={i} id={`v-pine-${i}-snow`}>
              <path d={pine.lit} />
              <path d={pine.dim} fill="currentColor" />
            </g>
          ))}
        </defs>
        <path d={STARS} className="village-stars" />
        <circle cx="900" cy="112" r="108" fill="url(#v-halo)" />
        <circle cx="900" cy="112" r="36" fill="url(#v-moon)" />
        <g fill="#b9cbe0" opacity=".5" transform="translate(-110 -16)">
          <circle cx="997" cy="118" r="7" />
          <circle cx="1019" cy="139" r="9.500" />
          <circle cx="1014" cy="109" r="4" />
          <circle cx="994" cy="140" r="3.500" />
        </g>
      </Layer>

      <Layer depth={0.36}>
        {PEAKS.map((mountain) => (
          <g key={mountain.body}>
            <path d={mountain.body} fill="url(#v-peak)" />
            <path d={mountain.lit} fill="url(#v-peak-lit)" opacity=".55" />
            <path d={mountain.snowDim} fill="#7f9fc6" opacity=".75" />
            <path d={mountain.snowLit} fill="#d3e4f7" opacity=".85" />
          </g>
        ))}
        <rect x={-EDGE} y="220" width={WIDTH + EDGE * 2} height="130" fill="url(#v-mist)" />
        <path d={FOREST_FAR} fill="#2b4d74" />
        <rect x={-EDGE} y="262" width={WIDTH + EDGE * 2} height="90" fill="url(#v-mist)" />
        <path d={FOREST_NEAR} fill="#15304e" />
      </Layer>

      {/* Moving parts get a layer of their own so only it repaints. */}
      <Layer depth={0.56} className="village-motion">
        <g transform="translate(0 331)">
          <Train />
        </g>
        {CABINS.map((house) => (
          <g key={house.x} transform={`translate(${f(house.x + house.w / 2 + house.depth * 0.62 + 5)} ${f(house.ground - house.h - house.roof - 24)})`}>
            {range(3).map((i) => (
              <circle key={i} className="smoke" r="8" fill="url(#v-smoke)" style={{ "--delay": `${(-i * 2 - (house.x % 7) * 0.2).toFixed(1)}s` }} />
            ))}
          </g>
        ))}
      </Layer>

      <Layer depth={0.6}>
        <path d={hill(back)} fill="url(#v-back)" />
        {MID.map((tree) => (
          <Pine key={tree.x} tree={tree} />
        ))}
        {CABINS.map((house) => (
          <Cabin key={house.x} house={house} lights={lights} toggle={toggle} />
        ))}
        {twinkling(GABLE_LIGHTS, ({ x, y, color }, i) => (
          <circle key={i} cx={f(x)} cy={f(y)} r="1.900" fill={color} pointerEvents="none" />
        ))}
        <Church />
      </Layer>

      <Layer depth={1}>
        <path className="village-prop" d={hill(front)} fill="url(#v-front)" onClick={throwSnowball} />
        <path d="M-90 452C200 428 420 470 700 448S1240 432 1690 458V720H-90Z" fill="#7fa2ca" opacity=".22" pointerEvents="none" />
        {FOOTPRINTS.map(([x, y]) => (
          <ellipse key={x} cx={f(x)} cy={f(y)} rx="4.200" ry="1.800" fill="#6f93bf" opacity=".55" pointerEvents="none" />
        ))}
        <Lamp x={566} />
        <Lamp x={934} />
        <VillageTree />
        {NEAR.map((tree) => (
          <Pine key={tree.x} tree={tree} near />
        ))}
        <Snowman faceRef={faceRef} />
      </Layer>
    </div>
  );
}
