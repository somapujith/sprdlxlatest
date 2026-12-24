// Glossy Christmas tree baubles: the holiday stand-in for the rocky meteors in
// meteor.js, with the same `{ root, update, innerRadius }` interface.
//
// Every bauble is one draw call: a shell pre-cut into six segments whose
// motion runs in the vertex shader, so it can open like a
// flower on focus. What makes each of the seven different is a GLSL `design`
// (cut mirrors, wired quilting, etched frost, candy swirl, syrup coil, dewy
// ribs, snow globe) painted in the ball's own space on top of a standard
// physically based material, so all of them mirror the holiday environment.
import {
  AdditiveBlending,
  BackSide,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  HalfFloatType,
  IcosahedronGeometry,
  InstancedMesh,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PMREMGenerator,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  RingGeometry,
  SRGBColorSpace,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  WebGLRenderTarget,
} from "three";
import { TAU, lcg } from "./timeline";

const RADIUS = 1.2;
const PETALS = 6;
const TRAVEL = 0.56;
const DEPTH = -0.1;
const TILT = 0.3;
const MEDALLION = 0.5;
const RIM_ANGLE = Math.asin(MEDALLION / RADIUS);

const compactDevice = () => typeof matchMedia !== "undefined" && matchMedia("(max-width: 700px), (pointer: coarse)").matches;

/* ---------------------------------------------------------------- designs */

// `p` is the unit direction on the closed ball, `px` the size of a pixel there.
const commonChunk = /* glsl */ `
uniform float uTime;
uniform float uOpen;
uniform float uHover;
uniform vec3 uGlow;
uniform mat3 normalMatrix;
varying vec3 vBall;
varying vec3 vEye;
varying vec3 vHinge;
varying float vPart;
const float TURN = 6.2831853;
float hash1(float n) { return fract(sin(n * 91.3458) * 47453.5453); }
float hash3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
vec3 spin(vec3 v, vec3 axis, float angle) {
  return mix(axis * dot(axis, v), v, cos(angle)) + cross(axis, v) * sin(angle);
}
// Loose flakes, each tilted its own way: x = brightness, yzw = its lean.
vec4 glitter(vec3 p, float density) {
  vec3 cell = floor(p * density);
  return vec4(hash3(cell), hash3(cell + 7.1) - 0.5, hash3(cell + 13.7) - 0.5, hash3(cell + 29.3) - 0.5);
}
struct Paint { vec3 color; vec3 normal; vec3 glow; float rough; float metal; float coat; };
`;

const DESIGNS = {
  // Any venture without its own design: a mirror ball in its colour with a
  // sugared band around the middle.
  default: /* glsl */ `
  void design(vec3 p, float px, inout Paint paint) {
    float band = 1.0 - smoothstep(0.16, 0.16 + px, abs(p.y + 0.05 * sin(atan(p.z, p.x) * 8.0)));
    vec4 sugar = glitter(p, 80.0);
    paint.color = mix(uGlow * 0.85, vec3(1.0, 0.94, 0.86), band);
    paint.normal = normalize(p + sugar.yzw * 0.7 * band);
    paint.rough = mix(0.06, 0.2, band);
    paint.glow += uGlow * band * step(0.9, sugar.x) * 0.6;
  }`,

  // Volery: an emerald mirror ball of hand-set tiles.
  volery: /* glsl */ `
  void design(vec3 p, float px, inout Paint paint) {
    const float ROWS = 19.0;
    float lat = asin(clamp(p.y, -1.0, 1.0));
    float rowAt = (lat / PI + 0.5) * ROWS;
    float row = floor(rowAt);
    float centreLat = ((row + 0.5) / ROWS - 0.5) * PI;
    float cols = max(3.0, floor(cos(centreLat) * ROWS * 2.0 + 0.5));
    float colAt = (atan(p.z, p.x) / TURN + 0.5) * cols;
    float col = floor(colAt);
    float centreLon = ((col + 0.5) / cols - 0.5) * TURN;
    vec3 tile = vec3(cos(centreLat) * cos(centreLon), sin(centreLat), cos(centreLat) * sin(centreLon));
    float h = hash1(row * 53.0 + col);
    float k = hash1(row * 17.0 + col * 3.7 + 9.0);
    vec2 inset = vec2(0.5 - abs(fract(colAt) - 0.5), 0.5 - abs(fract(rowAt) - 0.5)) * vec2(TURN / cols * cos(centreLat), PI / ROWS);
    float edge = min(inset.x, inset.y);
    float gap = 1.0 - smoothstep(0.004, 0.006 + px * 1.3, edge);
    float bevel = 1.0 - smoothstep(0.010, 0.016 + px, edge);
    // Flat glass, set a touch unevenly, so each tile catches its own light.
    paint.normal = normalize(mix(tile, p, 0.16) + (vec3(h, k, hash1(h * 91.0)) - 0.5) * 0.10 + (p - tile) * bevel * 2.0);
    vec3 glass = mix(vec3(0.02, 0.46, 0.27), vec3(0.10, 0.86, 0.56), k);
    glass = mix(glass, vec3(0.78, 0.98, 0.90), step(0.80, h));
    paint.color = mix(glass, vec3(0.01, 0.05, 0.035), gap);
    paint.rough = mix(0.045, 0.6, gap);
    paint.metal = 1.0 - gap * 0.6;
    // Now and then a tile flares as if a spotlight found it.
    paint.glow += glass * pow(max(0.0, sin(uTime * 0.9 + h * 60.0)), 30.0) * (1.0 - gap) * step(0.55, k) * 0.9;
    paint.coat = 0.0;
  }`,

  // Anthill Ventures: sapphire cut into diamonds, wired in gold, ruby studs.
  "anthill-ventures": /* glsl */ `
  void design(vec3 p, float px, inout Paint paint) {
    const float N = 13.0;
    float lat = clamp(asin(clamp(p.y, -1.0, 1.0)), -1.32, 1.32);
    float lon = atan(p.z, p.x);
    float along = log(tan(0.7853982 + lat * 0.5));
    vec2 q = vec2(lon + along, lon - along) * N / TURN;
    vec2 f = fract(q) - 0.5;
    float unit = max(0.2, cos(lat)) * TURN / (N * 1.41421);
    vec3 east = vec3(-sin(lon), 0.0, cos(lon));
    vec3 north = vec3(-sin(lat) * cos(lon), cos(lat), -sin(lat) * sin(lon));
    vec3 du = (east + north) * 0.7071;
    vec3 dv = (east - north) * 0.7071;
    float reach = max(abs(f.x), abs(f.y));
    vec3 side = abs(f.x) > abs(f.y) ? du * sign(f.x) : dv * sign(f.y);
    // Brilliant cut: a flat table with four facets around it.
    float facet = smoothstep(0.23, 0.23 + px / unit, reach);
    paint.normal = normalize(p + side * facet * 0.30);
    float id = hash1(dot(floor(q), vec2(7.0, 31.0)));
    paint.color = mix(vec3(0.015, 0.07, 0.52), vec3(0.06, 0.25, 0.95), id * 0.7 + facet * 0.3);
    paint.rough = 0.07;
    paint.metal = 0.92;
    float wireAt = (0.5 - reach) * unit;
    float wire = 1.0 - smoothstep(0.011, 0.011 + px * 1.4, wireAt);
    vec2 corner = (0.5 - abs(f)) * unit;
    float stud = length(corner);
    float bead = 1.0 - smoothstep(0.036, 0.036 + px * 1.4, stud);
    float ruby = 1.0 - smoothstep(0.024, 0.024 + px * 1.4, stud);
    paint.normal = normalize(mix(paint.normal, p - side * wireAt / 0.011 * 0.8, wire));
    vec3 lift = -du * sign(f.x) * corner.x - dv * sign(f.y) * corner.y;
    paint.normal = normalize(mix(paint.normal, p + lift * 22.0, bead));
    float gold = max(wire, bead);
    paint.color = mix(paint.color, vec3(1.0, 0.70, 0.28), gold);
    paint.rough = mix(paint.rough, 0.16, gold);
    paint.metal = mix(paint.metal, 1.0, gold);
    paint.color = mix(paint.color, vec3(0.95, 0.05, 0.08), ruby);
    paint.glow += vec3(0.5, 0.01, 0.02) * ruby;
    paint.coat = 0.35;
  }`,

  // Esthetic Insights: satin amethyst, snowflakes etched in silver.
  "esthetic-insights": /* glsl */ `
  float flake(vec2 q, float seed) {
    float r = length(q);
    float a = abs(mod(atan(q.y, q.x) + seed * 6.0, 1.0471976) - 0.5235988);
    vec2 arm = r * vec2(cos(a), sin(a));
    float d = max(arm.y - 0.035, arm.x - 0.96);
    float first = 0.30 + 0.16 * fract(seed * 7.7);
    for (int i = 0; i < 3; i++) {
      float len = 0.30 - float(i) * 0.075;
      vec2 b = vec2(arm.x - first - float(i) * 0.21, arm.y);
      float s = clamp(dot(b, vec2(0.5, 0.866)), 0.0, len);
      d = min(d, length(b - vec2(0.5, 0.866) * s) - 0.030);
    }
    return min(d, abs(arm.x - 0.17) - 0.028);
  }
  void design(vec3 p, float px, inout Paint paint) {
    float low = smoothstep(0.7, -0.9, p.y);
    paint.color = mix(vec3(0.33, 0.13, 0.72), vec3(0.78, 0.62, 1.0), low * low);
    paint.rough = 0.30;
    paint.metal = 0.62;
    vec4 frost = glitter(p, 120.0);
    paint.normal = normalize(p + frost.yzw * 0.10);
    paint.glow += vec3(0.75, 0.65, 1.0) * step(0.986, frost.x) * 0.35;
    float ice = 0.0;
    for (int i = 0; i < 16; i++) {
      float n = float(i);
      float y = 1.0 - (n + 0.5) / 8.0;
      float a = n * 2.3999632;
      vec3 c = vec3(sqrt(1.0 - y * y) * cos(a), y, sqrt(1.0 - y * y) * sin(a));
      float size = 0.20 + 0.19 * hash1(n + 3.0);
      if (dot(p, c) < cos(size)) continue;
      vec3 t = normalize(cross(c, vec3(0.31, 0.95, 0.07)));
      vec2 q = vec2(dot(p, t), dot(p, cross(c, t))) / size;
      ice = max(ice, 1.0 - smoothstep(-px / size * 0.7, px / size * 0.7, flake(q, hash1(n))));
    }
    vec4 silver = glitter(p, 70.0);
    paint.color = mix(paint.color, vec3(0.94, 0.95, 1.0), ice);
    paint.rough = mix(paint.rough, 0.13, ice);
    paint.metal = mix(paint.metal, 1.0, ice);
    paint.normal = normalize(mix(paint.normal, p + silver.yzw * 0.5, ice));
    paint.glow += vec3(0.55, 0.52, 0.75) * ice * (0.16 + 0.8 * step(0.93, silver.x));
    paint.coat = 0.75;
  }`,

  // Lipi: a hand-pulled candy swirl in cyan, cream and marker pink.
  lipi: /* glsl */ `
  float w;
  float ribbon(float s, float a, float b) { return smoothstep(a - w, a + w, s) * (1.0 - smoothstep(b - w, b + w, s)); }
  void design(vec3 p, float px, inout Paint paint) {
    const float N = 5.0;
    float lat = asin(clamp(p.y, -1.0, 1.0));
    float s = fract(atan(p.z, p.x) / TURN * N + (0.62 * lat + 0.16 * sin(lat * 2.0)) * N * 0.5);
    w = px * length(vec2(N / TURN / max(0.12, cos(lat)), N * 0.5 * (0.62 + 0.32 * cos(lat * 2.0))));
    float cream = ribbon(s, 0.46, 0.72);
    float pink = ribbon(s, 0.80, 0.93);
    float mint = ribbon(s, 0.13, 0.20);
    paint.color = mix(vec3(0.02, 0.56, 0.68), vec3(0.98, 0.95, 0.90), cream);
    paint.color = mix(paint.color, vec3(1.0, 0.13, 0.46), pink);
    paint.color = mix(paint.color, vec3(0.60, 1.0, 0.98), mint);
    paint.metal = mix(0.85, 0.05, cream);
    paint.rough = mix(0.10, 0.28, cream);
    // Rows of sugar glitter along the ribbons' edges.
    float line = max(max(ribbon(s, 0.445, 0.475), ribbon(s, 0.705, 0.735)), max(ribbon(s, 0.782, 0.804), ribbon(s, 0.926, 0.948)));
    vec4 sugar = glitter(p, 85.0);
    paint.color = mix(paint.color, vec3(1.0, 0.86, 0.62), line);
    paint.metal = mix(paint.metal, 1.0, line);
    paint.normal = normalize(p + sugar.yzw * 0.7 * line);
    paint.glow += vec3(1.0, 0.85, 0.6) * line * step(0.82, sugar.x) * 0.7;
  }`,

  // Jalebi Games: a fat coil of syrupy jalebi piped around a champagne mirror.
  "jalebi-games": /* glsl */ `
  void design(vec3 p, float px, inout Paint paint) {
    const float COILS = 6.0;
    float lat = asin(clamp(p.y, -1.0, 1.0));
    float lon = atan(p.z, p.x);
    vec3 east = vec3(-sin(lon), 0.0, cos(lon));
    vec3 north = vec3(-sin(lat) * cos(lon), cos(lat), -sin(lat) * sin(lon));
    // Piped by hand, so the line wanders and swells a little.
    float wander = 0.055 * sin(lon * 5.0 + lat * 6.0) + 0.03 * sin(lon * 9.0 - lat * 4.0);
    float s = (lat / PI + 0.5) * COILS + lon / TURN + wander;
    vec2 slope = vec2(1.0 / TURN / max(0.15, cos(lat)), COILS / PI);
    float across = (fract(s) - 0.5) / length(slope);
    float width = 0.158 + 0.012 * sin(lon * 13.0 + lat * 17.0);
    float x = clamp(across / width, -1.0, 1.0);
    float tube = 1.0 - smoothstep(width - px, width + px, abs(across));
    float dome = sqrt(max(0.0, 1.0 - x * x));
    vec3 side = normalize(east * slope.x + north * slope.y);
    vec4 grain = glitter(p, 60.0);
    vec3 round = normalize(p * (dome + 0.25) + side * x + grain.yzw * 0.10);
    // Champagne mirror between the coils, shaded where the syrup sits on it.
    float shade = smoothstep(width - 0.01, width + 0.07, abs(across));
    paint.color = mix(vec3(1.0, 0.80, 0.52) * (0.18 + 0.82 * shade), vec3(1.0, 0.27, 0.015), tube);
    paint.normal = normalize(mix(p, round, tube));
    paint.metal = mix(1.0, 0.18, tube);
    paint.rough = mix(0.07, 0.16, tube);
    // Light soaks through the syrup: honey at the edges, deep orange in the middle.
    paint.glow += mix(vec3(0.62, 0.07, 0.0), vec3(0.95, 0.30, 0.02), pow(1.0 - dome, 1.5)) * tube * 0.42;
    paint.glow += vec3(1.0, 0.75, 0.4) * tube * step(0.965, grain.x) * 0.45;
    paint.coat = tube;
  }`,

  // Pulp: a pearly ribbed drop in pink-to-peach ombré, beaded with dew.
  pulp: /* glsl */ `
  void design(vec3 p, float px, inout Paint paint) {
    float t = smoothstep(-0.85, 0.75, p.y);
    paint.color = mix(vec3(1.0, 0.62, 0.42), vec3(0.98, 0.16, 0.46), smoothstep(0.0, 0.55, t));
    paint.color = mix(paint.color, vec3(1.0, 0.72, 0.84), smoothstep(0.62, 1.0, t));
    float lon = atan(p.z, p.x);
    paint.color *= 0.86 + 0.16 * cos(lon * 14.0) * smoothstep(1.0, 0.7, abs(p.y));
    paint.rough = 0.20;
    paint.metal = 0.45;
    // Dew: at most one drop per cell, kept clear of the seams between cells.
    float lat = asin(clamp(p.y, -1.0, 1.0));
    float row = floor((lat / PI + 0.5) * 17.0);
    float centreLat = ((row + 0.5) / 17.0 - 0.5) * PI;
    float cols = max(3.0, floor(cos(centreLat) * 34.0));
    float col = floor((lon / TURN + 0.5) * cols);
    float h = hash1(row * 37.0 + col);
    if (h > 0.52) {
      float size = 0.022 + 0.050 * hash1(h * 77.0);
      float room = (0.092 - size) * 0.9;
      float cLat = centreLat + (hash1(h * 13.0) - 0.5) * 2.0 * room;
      float cLon = ((col + 0.5) / cols - 0.5) * TURN + (hash1(h * 29.0) - 0.5) * 2.0 * room / max(0.2, cos(centreLat));
      vec3 off = p - vec3(cos(cLat) * cos(cLon), sin(cLat), cos(cLat) * sin(cLon));
      float d = length(off) / size;
      float drop = 1.0 - smoothstep(1.0 - px / size, 1.0 + px / size, d);
      paint.normal = normalize(mix(paint.normal, p + off / size * 0.85, drop));
      paint.rough = mix(paint.rough, 0.03, drop);
      // Light pools on the far side of a drop, as in real water.
      float pool = smoothstep(0.35, -0.9, off.y / size);
      paint.color = mix(paint.color, paint.color * 0.72 + vec3(0.32, 0.22, 0.24) * pool, drop);
      paint.glow += vec3(1.0, 0.75, 0.8) * drop * smoothstep(0.5, 1.0, d) * pool * 0.25;
    }
  }`,

  // Sunday Everyday: a glass globe with a slow golden morning inside.
  "sunday-everyday": /* glsl */ `
  void design(vec3 p, float px, inout Paint paint) {
    vec3 view = normalize(vEye);
    vec3 ray = refract(-view, p, 0.80);
    float far = -2.0 * dot(p, ray);
    vec3 exit = normalize(p + ray * far);
    // Everything stands upright in the globe and turns to face the viewer.
    vec2 ahead = -normalize(view.xz + vec2(0.0001));
    vec2 across = vec2(-ahead.y, ahead.x);
    float slope = max(0.05, dot(ray.xz, ahead));
    vec3 scene = mix(vec3(1.0, 0.66, 0.24), vec3(0.98, 0.36, 0.20), smoothstep(-0.25, 0.35, exit.y));
    scene = mix(scene, vec3(0.16, 0.20, 0.52), smoothstep(0.25, 0.95, exit.y));
    float sun = max(0.0, dot(exit, normalize(vec3(ahead.x, 0.62, ahead.y))));
    scene += vec3(1.0, 0.78, 0.36) * (pow(sun, 9.0) * 0.55 + smoothstep(0.972, 0.978, sun) * 0.9);
    float ground = -0.46 + 0.05 * sin(exit.x * 3.0 + 1.0) * cos(exit.z * 2.6);
    float nearest = far;
    float hit = p.y < ground ? 0.0 : ray.y < -0.001 ? (ground - p.y) / ray.y : 1e3;
    if (hit < far) {
      nearest = max(hit, 0.02);
      vec3 q = p + ray * hit;
      float lit = 0.62 + 0.38 * smoothstep(-0.7, 0.8, dot(q.xz, ahead)) + 0.08 * sin(q.x * 9.0 + 3.0 * sin(q.z * 5.0));
      scene = mix(vec3(0.42, 0.40, 0.70), vec3(1.0, 0.88, 0.70), lit);
      scene += vec3(1.0, 0.9, 0.7) * step(0.985, hash3(floor(q * 95.0))) * 0.6;
    }
    // Snowy pines around the edge, each a flat card facing the viewer.
    for (int i = 0; i < 8; i++) {
      float n = float(i);
      float a = n * 0.7853982 + 0.5 * hash1(n + 2.0);
      vec2 at = vec2(cos(a), sin(a)) * (0.52 + 0.24 * hash1(n + 5.0));
      float t = dot(at - p.xz, ahead) / slope;
      if (t < 0.0 || t > nearest) continue;
      vec3 q = p + ray * t;
      float tall = 0.42 + 0.30 * hash1(n + 9.0);
      float y = (q.y + 0.50) / tall;
      if (y < 0.0 || y > 1.0) continue;
      float x = abs(dot(q.xz - at, across));
      float tier = fract(y * 3.0);
      // Soften the step from one tier to the next.
      tier = mix(1.0, tier, smoothstep(0.0, px * 5.0 / tall, tier));
      float width = 0.40 * tall * (1.0 - y) * (1.12 - 0.42 * tier) + 0.004;
      float mask = 1.0 - smoothstep(width - px * 1.5, width + px * 1.5, x) * smoothstep(0.0, px * 2.0 / tall, y);
      vec3 pine = mix(vec3(0.03, 0.17, 0.15), vec3(1.0, 0.93, 0.84), smoothstep(0.52, 0.95, tier));
      vec2 bulbAt = vec2(dot(q.xz - at, across), q.y) * 26.0;
      vec3 cell = vec3(floor(bulbAt), n);
      float bulb = 1.0 - smoothstep(0.16, 0.16 + px * 40.0, length(fract(bulbAt) - 0.5));
      pine += vec3(1.0, 0.7, 0.25) * bulb * step(0.80, hash3(cell)) * (0.6 + 0.4 * sin(uTime * 3.0 + hash3(cell + 2.0) * 40.0));
      scene = mix(scene, pine, mask);
      if (mask > 0.5) nearest = t;
    }
    // Snow and gold leaf turning slowly in the water, at three depths.
    for (int i = 0; i < 3; i++) {
      float n = float(i);
      float t = (n * 0.42 - 0.35 - dot(p.xz, ahead)) / slope;
      if (t < 0.0 || t > nearest) continue;
      vec3 q = p + ray * t;
      vec2 g = vec2(dot(q.xz, across) + 0.05 * sin(uTime * 0.6 + q.y * 5.0 + n), q.y + uTime * (0.045 + 0.02 * n)) * (9.0 + 2.0 * n);
      float h = hash3(vec3(floor(g), n + 4.0));
      vec2 o = fract(g) - 0.5 - (vec2(h, fract(h * 17.0)) - 0.5) * 0.6;
      float fleck = 1.0 - smoothstep(0.07, 0.07 + px * 14.0, length(o));
      scene = mix(scene, h > 0.72 ? vec3(1.6, 1.15, 0.45) : vec3(1.25), fleck * step(0.35, h));
    }
    float rim = pow(1.0 - max(0.0, dot(p, view)), 3.0);
    // The glass turns to gilding as the globe opens.
    float gilt = smoothstep(0.0, 0.35, uOpen);
    paint.color = mix(vec3(0.03, 0.025, 0.02), vec3(1.0, 0.72, 0.20), gilt);
    paint.metal = gilt;
    paint.rough = 0.05 + 0.08 * gilt;
    paint.glow += scene * (0.92 - 0.55 * rim) * (1.0 - gilt);
  }`,
};

const sphere = () => RADIUS;

/** Silhouettes other than the plain sphere, as radius along a unit direction. */
const SHAPES = {
  // Ribbed, drawn out to a point underneath.
  pulp: (x, y, z, rib = Math.cos(14 * Math.atan2(z, x))) => {
    const ribs = 0.026 * rib * MathUtils.smoothstep(1 - Math.abs(y), 0, 0.3);
    const drop = Math.max(0, -y);
    return RADIUS * (0.96 + ribs + 0.3 * drop ** 9 + 0.05 * drop ** 2);
  },
};

// The smooth surface that just touches the ribs, for seating the medallion.
SHAPES.pulp.envelope = (x, y, z) => SHAPES.pulp(x, y, z, 1);

/** Medallion enamel and rim, and the bow, for each venture. */
const TRIM = {
  default: { enamel: "#0b1424", rim: "#f0b552", ribbon: "#b3152e" },
  volery: { enamel: "#04251b", rim: "#d8e6e0", ribbon: "#c9973c" },
  "anthill-ventures": { enamel: "#06103a", rim: "#f0b552", ribbon: "#b3152e" },
  "esthetic-insights": { enamel: "#2a1152", rim: "#e9e6f4", ribbon: "#d9cdf2" },
  lipi: { enamel: "#fb61ad", rim: "#fff1df", ribbon: "#f0357f", fill: 1 },
  "jalebi-games": { enamel: "#1d0b06", rim: "#ffb04a", ribbon: "#6d0f22" },
  pulp: { enamel: "#ef5c98", rim: "#ffd9c9", ribbon: "#f7e6dc", fill: 0.99 },
  "sunday-everyday": { enamel: "#0272bc", rim: "#ffd25a", ribbon: "#0a5fae" },
};

/* --------------------------------------------------------------- geometry */

/** A shell in six orange-slices around z: outer faces first, then the lining. */
function shellGeometry(radiusAt, across, down) {
  const positions = [];
  const normals = [];
  const petals = [];
  const parts = [];
  const outer = [];
  const inner = [];
  const dir = new Vector3();
  const east = new Vector3();
  const north = new Vector3();
  const point = new Vector3();
  const lining = new Vector3();
  const normal = new Vector3();
  const flip = new Vector3();
  const a = new Vector3();
  const b = new Vector3();
  const project = (target) => {
    target.normalize();
    return target.multiplyScalar(radiusAt(target.x, target.y, target.z));
  };
  const push = (p, n, petal, part) => {
    positions.push(p.x, p.y, p.z);
    normals.push(n.x, n.y, n.z);
    petals.push(petal);
    parts.push(part);
    return parts.length - 1;
  };
  const row = across + 1;
  for (let petal = 0; petal < PETALS; petal++) {
    const outside = [];
    const inside = [];
    const cuts = [[], []];
    for (let j = 0; j <= down; j++) {
      const theta = (j / down) * Math.PI;
      for (let i = 0; i <= across; i++) {
        const phi = ((petal + i / across) / PETALS) * TAU;
        dir.set(Math.sin(theta) * Math.cos(phi), Math.sin(theta) * Math.sin(phi), Math.cos(theta));
        east.set(-Math.sin(phi), Math.cos(phi), 0);
        north.crossVectors(dir, east);
        project(point.copy(dir));
        // Normal from two small steps along the surface.
        project(a.copy(dir).addScaledVector(east, 0.002)).sub(point);
        project(b.copy(dir).addScaledVector(north, 0.002)).sub(point);
        normal.crossVectors(a, b).normalize();
        if (normal.dot(dir) < 0) normal.negate();
        lining.copy(point).multiplyScalar(0.94);
        outside.push(push(point, normal, petal, 0));
        inside.push(push(lining, flip.copy(normal).negate(), petal, 1));
        if (i === 0 || i === across) {
          const side = i ? 1 : 0;
          flip.copy(east).multiplyScalar(side ? 1 : -1);
          cuts[side].push(push(point, flip, petal, 1), push(lining, flip, petal, 1));
        }
      }
    }
    for (let j = 0; j < down; j++) {
      for (let i = 0; i < across; i++) {
        const p = j * row + i;
        const r = p + row;
        outer.push(outside[p], outside[r], outside[p + 1], outside[p + 1], outside[r], outside[r + 1]);
        inner.push(inside[p], inside[p + 1], inside[r], inside[p + 1], inside[r + 1], inside[r]);
      }
      cuts.forEach((cut, side) => {
        const k = 2 * j;
        const quad = [cut[k], cut[k + 1], cut[k + 2], cut[k + 2], cut[k + 1], cut[k + 3]];
        inner.push(...(side ? quad.reverse() : quad));
      });
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  geometry.setAttribute("aPetal", new Float32BufferAttribute(petals, 1));
  geometry.setAttribute("aPart", new Float32BufferAttribute(parts, 1));
  geometry.setIndex([...outer, ...inner]);
  geometry.computeBoundingSphere();
  // Closed balls draw only the outer faces: same buffers, shorter range.
  const closed = new BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes)) closed.setAttribute(name, attribute);
  closed.setIndex(geometry.index);
  closed.setDrawRange(0, outer.length);
  // The mesh only holds one of the two at a time, so they are released together.
  closed.addEventListener("dispose", () => geometry.dispose());
  return { whole: geometry, closed };
}

/* --------------------------------------------------------------- material */

const shellVertexHead = /* glsl */ `
attribute float aPetal;
attribute float aPart;
uniform float uOpen;
varying vec3 vBall;
varying vec3 vEye;
varying vec3 vHinge;
varying float vPart;
vec3 ballSpin(vec3 v, vec3 axis, float angle) {
  return mix(axis * dot(axis, v), v, cos(angle)) + cross(axis, v) * sin(angle);
}
`;

const PEARL = { "esthetic-insights": 0.55, pulp: 0.7 };

function baubleMaterial(id, design, uniforms) {
  const pearl = PEARL[id];
  const material = new MeshPhysicalMaterial({
    name: "Meteor bauble",
    color: "#ffffff",
    metalness: 1,
    roughness: 0.1,
    // Volery's tiles are bare mirror; without a coat to blend it's cheaper too.
    clearcoat: id === "volery" ? 0 : 1,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.25,
    emissive: "#000000",
    emissiveIntensity: 0,
    ...(pearl ? { iridescence: pearl, iridescenceIOR: 1.6 } : {}),
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      shellVertexHead +
      shader.vertexShader
        .replace(
          "#include <beginnormal_vertex>",
          /* glsl */ `#include <beginnormal_vertex>
        float ballAngle = (aPetal + 0.5) * 1.0471976;
        vec2 ballOut = vec2(cos(ballAngle), sin(ballAngle));
        vHinge = vec3(-ballOut.y, ballOut.x, 0.0);
        objectNormal = ballSpin(objectNormal, vHinge, ${TILT.toFixed(2)} * uOpen);`,
        )
        .replace(
          "#include <begin_vertex>",
          /* glsl */ `#include <begin_vertex>
        vBall = position;
        vPart = aPart;
        vEye = (cameraPosition - modelMatrix[3].xyz) * mat3(modelMatrix) / dot(modelMatrix[0].xyz, modelMatrix[0].xyz) - position;
        transformed = ballSpin(position * (1.0 - 0.14 * uOpen), vHinge, ${TILT.toFixed(2)} * uOpen);
        transformed += vec3(ballOut * (${TRAVEL.toFixed(2)} * uOpen), ${DEPTH.toFixed(2)} * uOpen);`,
        );
    shader.fragmentShader =
      commonChunk +
      // The designs use PI, which three only defines further down.
      `\n#ifndef PI\n#define PI 3.141592653589793\n#endif\n${design}\n` +
      shader.fragmentShader
        .replace(
          "#include <emissivemap_fragment>",
          /* glsl */ `#include <emissivemap_fragment>
        vec3 ballDir = normalize(vBall);
        Paint paint = Paint(vec3(1.0), ballDir, vec3(0.0), 0.1, 1.0, 1.0);
        if (vPart < 0.5) {
          design(ballDir, length(fwidth(vBall)) * 0.6, paint);
          // The shape's own normal, plus whatever relief the design adds.
          vec3 relief = spin(paint.normal - ballDir, normalize(vHinge), ${TILT.toFixed(2)} * uOpen);
          normal = normalize(normal + normalMatrix * relief / length(normalMatrix[0]));
        } else {
          // Gilded lining, lit by the glow at the heart of the ball.
          paint.color = vec3(1.0, 0.74, 0.36);
          paint.rough = 0.26;
          paint.glow = mix(uGlow, vec3(1.0, 0.72, 0.36), 0.45) * (0.10 + 0.35 * uOpen);
          paint.coat = 0.3;
        }
        diffuseColor.rgb = paint.color;
        roughnessFactor = paint.rough;
        metalnessFactor = paint.metal;
        totalEmissiveRadiance += paint.glow;`,
        )
        .replace(
          "#include <lights_physical_fragment>",
          /* glsl */ `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoat *= paint.coat;
        #endif`,
        )
        // Under the pointer the glass just catches a little more of the room.
        .replace(
          "#include <lights_fragment_maps>",
          /* glsl */ `#include <lights_fragment_maps>
        #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
          radiance *= 1.0 + 0.22 * uHover;
          #ifdef USE_CLEARCOAT
            clearcoatRadiance *= 1.0 + 0.35 * uHover;
          #endif
        #endif`,
        );
  };
  material.customProgramCacheKey = () => `bauble-${id}-v2`;
  return material;
}

/**
 * Builds a project's bauble. Same interface as createMeteor(). Pass one `shapes`
 * Map for the whole set and the plain spheres share a single geometry.
 */
export function createBauble(project, shapes = new Map()) {
  const { id } = project;
  const compact = compactDevice();
  const radiusAt = SHAPES[id] ?? sphere;
  const uniforms = {
    uTime: { value: 0 },
    uOpen: { value: 0 },
    uHover: { value: 0 },
    uGlow: { value: new Color(project.light ?? "#ffd08a") },
  };

  const root = new Group();
  root.name = `${id} bauble`;
  const fine = SHAPES[id] ? 1.6 : 1;
  if (!shapes.has(radiusAt)) shapes.set(radiusAt, shellGeometry(radiusAt, Math.round((compact ? 9 : 14) * fine), Math.round((compact ? 32 : 48) * fine)));
  const { whole, closed } = shapes.get(radiusAt);
  const shell = new Mesh(closed, baubleMaterial(id, DESIGNS[id] ?? DESIGNS.default, uniforms));
  shell.name = "Bauble shell";
  shell.frustumCulled = false;

  // The light at the heart of the opened ball: a halo ring and soft rays.
  const heart = new Mesh(
    new PlaneGeometry(3.6, 3.6),
    new ShaderMaterial({
      name: "Bauble heart",
      uniforms: { uOpen: uniforms.uOpen, uTime: uniforms.uTime, uGlow: uniforms.uGlow },
      vertexShader: "varying vec2 vLocal; void main(){vLocal=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}",
      fragmentShader: /* glsl */ `uniform float uOpen,uTime; uniform vec3 uGlow; varying vec2 vLocal;
        void main(){
          float r=length(vLocal),a=atan(vLocal.y,vLocal.x);
          float ring=exp(-pow((r-.60)/.012,2.))*.55+exp(-pow((r-.60)/.075,2.))*.30;
          float rays=(.55+.45*sin(a*6.+uTime*.25))*(.7+.3*sin(a*17.-uTime*.4));
          float glow=exp(-r*r*1.9)*(.30+.45*rays)*(1.-smoothstep(1.4,1.8,r));
          float amount=(ring+glow)*smoothstep(.1,.8,uOpen);
          if(amount<.003)discard;
          gl_FragColor=vec4(mix(uGlow,vec3(1.,.93,.8),.35+.4*exp(-r*r*3.)),min(1.,amount));
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
      forceSinglePass: true,
      toneMapped: false,
    }),
  );
  heart.name = "Bauble heart";
  heart.visible = false;
  shell.raycast = heart.raycast = () => {};
  root.add(shell, heart);

  const pearlCenter = [0, 0, 0.15];
  const closedRadius = whole.boundingSphere.center.length() + whole.boundingSphere.radius;
  root.userData = {
    artifactKind: id,
    closedBodyRadius: closedRadius,
    maxOpenRadius: closedRadius + Math.hypot(TRAVEL, DEPTH),
    hoverEnvelopePadding: 0.07,
    hoverAmount: 0,
    openAmount: 0,
    innerRadius: 0,
    pearlCenter,
    radiusAt,
    ribbon: (TRIM[id] ?? TRIM.default).ribbon,
  };

  const update = (open, hover = 0, time = 0) => {
    const o = MathUtils.clamp(Number.isFinite(open) ? open : 0, 0, 1);
    const h = MathUtils.clamp(Number.isFinite(hover) ? hover : 0, 0, 1) * (1 - MathUtils.smoothstep(o, 0, 0.22));
    const openEase = o * o * (3 - 2 * o);
    const hoverEase = h * h * (3 - 2 * h);
    uniforms.uTime.value = Number.isFinite(time) ? time % 1e4 : 0;
    uniforms.uOpen.value = openEase;
    uniforms.uHover.value = hoverEase;
    // The lining is only worth drawing once the shell has parted.
    shell.geometry = o > 0.001 ? whole : closed;
    heart.visible = o > 0.05;
    heart.position.z = 0.02 + 0.1 * openEase;
    heart.scale.setScalar(0.6 + 0.4 * openEase);
    pearlCenter[2] = 0.15 + 0.1 * openEase;
    // The ball stays whole under the pointer, so cap and medallion stay seated.
    root.userData.openAmount = openEase;
  };
  update(0);
  return { root, update, innerRadius: 0 };
}

/** Distance from Earth's centre at which a bauble of this scale touches down. */
export const baubleLanding = (earthRadius, scale, margin = 0.006) => earthRadius + RADIUS * scale + margin;

/* -------------------------------------------------------------- medallion */

/**
 * The logo as an enamel medallion: a domed disc that follows the curve of the
 * ball, set in a roped metal rim. Same interface as createLogoBadge().
 */
export function createLogoMedallion(host, project, onChange) {
  const style = TRIM[project.id] ?? TRIM.default;
  const compact = compactDevice();
  const size = compact ? 512 : 1024;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;

  const group = new Group();
  group.name = `logo-medallion-${project.id}`;
  const depthAt = (r) => Math.sqrt(RADIUS * RADIUS - r * r) - RADIUS;
  const dome = new RingGeometry(0, MEDALLION, 72, 8);
  const position = dome.getAttribute("position");
  const normal = dome.getAttribute("normal");
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = depthAt(Math.hypot(x, y));
    position.setZ(i, z);
    normal.setXYZ(i, x / RADIUS, y / RADIUS, (z + RADIUS) / RADIUS);
  }
  const enamel = new MeshPhysicalMaterial({
    name: "Enamel",
    map: texture,
    emissive: "#ffffff",
    emissiveMap: texture,
    emissiveIntensity: 0.34,
    metalness: 0,
    roughness: 0.35,
    clearcoat: 0.8,
    clearcoatRoughness: 0.08,
    envMapIntensity: 0.7,
    transparent: true,
  });
  const rope = new TorusGeometry(MEDALLION, 0.027, 12, compact ? 120 : 220);
  const ropePosition = rope.getAttribute("position");
  for (let i = 0; i < ropePosition.count; i++) {
    const x = ropePosition.getX(i);
    const y = ropePosition.getY(i);
    const z = ropePosition.getZ(i);
    const around = Math.atan2(y, x);
    const r = Math.hypot(x, y) - MEDALLION;
    const twist = 1 + 0.16 * Math.cos(44 * around + 2 * Math.atan2(z, r));
    const reach = MEDALLION + r * twist;
    ropePosition.setXYZ(i, Math.cos(around) * reach, Math.sin(around) * reach, z * twist + depthAt(MEDALLION) + 0.006);
  }
  rope.computeVertexNormals();
  const metal = new MeshStandardMaterial({ name: "Medallion rim", color: style.rim, metalness: 1, roughness: 0.2, envMapIntensity: 1.5, transparent: true });
  const face = new Mesh(dome, enamel);
  const rim = new Mesh(rope, metal);
  for (const mesh of [face, rim]) {
    mesh.raycast = () => {};
    mesh.frustumCulled = false;
  }
  group.add(face, rim);
  host.add(group);

  let disposed = false;
  const paint = (draw) => {
    context.fillStyle = style.enamel;
    context.fillRect(0, 0, size, size);
    draw();
    texture.needsUpdate = true;
  };
  paint(() => {
    context.fillStyle = "#f6f4ee";
    context.font = `600 ${size * 0.12}px Manrope, sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(project.title, size / 2, size / 2, size * 0.8);
  });

  let resolveReady;
  const ready = new Promise((resolve) => {
    resolveReady = resolve;
  });
  const settle = () => {
    resolveReady();
    onChange();
  };
  const image = new Image();
  image.onload = () => {
    if (disposed) return;
    const { naturalWidth: w, naturalHeight: h } = image;
    // Wordmarks fit inside the circle corner to corner; badge-like logos fill it.
    const scale = style.fill ? (size * style.fill) / Math.max(w, h) : (size * 0.88) / Math.hypot(w, h);
    paint(() => context.drawImage(image, (size - w * scale) / 2, (size - h * scale) / 2, w * scale, h * scale));
    settle();
  };
  image.onerror = settle;
  if (project.logo) image.src = project.logo;
  else settle();

  return {
    group,
    ready,
    prepareTexture(renderer) {
      if (!disposed) renderer.initTexture(texture);
    },
    setPresence(presence) {
      const shown = Math.min(1, presence);
      group.visible = shown > 0.001;
      enamel.opacity = metal.opacity = shown;
      group.scale.setScalar(0.8 + 0.2 * shown);
    },
    dispose() {
      disposed = true;
      image.onload = image.onerror = null;
      resolveReady();
      host.remove(group);
      for (const resource of [texture, dome, rope, enamel, metal]) resource.dispose();
    },
  };
}

/** Keeps a medallion flush on the surface between the camera and the ball. */
export function createMedallionPlacement(host, group) {
  const inverse = new Matrix4();
  const look = new Matrix4();
  const eye = new Vector3();
  const up = new Vector3();
  const orientation = new Quaternion();
  const center = new Vector3();
  const direction = new Vector3();
  const local = new Vector3();
  const side = new Vector3();
  const rise = new Vector3();
  const probe = new Vector3();
  return (camera, open, _innerRadius, meteor) => {
    const { pearlCenter, radiusAt } = meteor.userData;
    host.updateWorldMatrix(true, false);
    inverse.copy(host.matrixWorld).invert();
    camera.getWorldPosition(eye).applyMatrix4(inverse);
    camera.getWorldQuaternion(orientation);
    up.set(0, 1, 0).applyQuaternion(orientation).transformDirection(inverse);
    center.set(0, 0, pearlCenter[2] * open).applyQuaternion(meteor.quaternion);
    direction.copy(eye).sub(center).normalize();
    local.copy(direction).applyQuaternion(orientation.copy(meteor.quaternion).invert());
    // Clear the ribs of a shaped ball under the whole disc, not just its centre.
    const { envelope } = radiusAt;
    let surface = (envelope ?? radiusAt)(local.x, local.y, local.z);
    if (envelope) {
      side.set(-local.z, 0, local.x).normalize();
      rise.crossVectors(local, side);
      const reach = Math.sin(RIM_ANGLE);
      const depth = Math.cos(RIM_ANGLE);
      for (let i = 0; i < 8; i++) {
        const turn = (i / 8) * TAU;
        probe.copy(local).multiplyScalar(depth).addScaledVector(side, reach * Math.cos(turn)).addScaledVector(rise, reach * Math.sin(turn));
        surface = Math.max(surface, RADIUS + (envelope(probe.x, probe.y, probe.z) - RADIUS) / depth);
      }
    }
    surface += 0.016;
    group.position.copy(center).addScaledVector(direction, MathUtils.lerp(surface, 0.06, open));
    look.lookAt(eye, center, up);
    group.quaternion.setFromRotationMatrix(look);
    // Swings with the ball instead of staying level with the camera.
    if (host.rotation.z) group.quaternion.premultiply(orientation.setFromAxisAngle(direction, host.rotation.z));
  };
}

/* ------------------------------------------------------------ environment */

/**
 * What the baubles mirror: a polar night with aurora overhead, a warm paned
 * window, soft light panels and swags of fairy lights in high dynamic range.
 * Async so its shaders link off the main thread before anything is drawn.
 */
export async function createHolidayEnvironment(renderer) {
  const scene = new Scene();
  const random = lcg(2412);
  const resources = [];
  const keep = (resource) => {
    resources.push(resource);
    return resource;
  };
  const sky = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    vertexShader: "varying vec3 vDir; void main(){vDir=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
    fragmentShader: /* glsl */ `varying vec3 vDir;
      void main(){
        vec3 d=normalize(vDir);
        float lon=atan(d.x,d.z);
        vec3 c=mix(vec3(.020,.034,.070),vec3(.045,.085,.19),smoothstep(-.1,.9,d.y));
        // Snowfield below, lit from the horizon.
        c=mix(c,vec3(.13,.17,.26)*(.35+.65*smoothstep(-1.,0.,d.y)),smoothstep(.0,-.10,d.y));
        c+=vec3(1.,.52,.22)*exp(-pow(d.y/.07,2.))*.30*(.6+.4*sin(lon*2.));
        float hem=.30+.13*sin(lon*2.+.6)+.05*sin(lon*5.);
        float above=d.y-hem;
        float veil=smoothstep(-.05,.03,above)*exp(-max(0.,above)*4.5)*(.45+.55*sin(lon*13.+3.*sin(lon*3.)))*(.5+.5*sin(lon*1.5+1.));
        c+=mix(vec3(.10,1.1,.55),vec3(.45,.25,1.2),smoothstep(0.,.42,above))*max(0.,veil)*.9;
        gl_FragColor=vec4(c,1.);
      }`,
  });
  scene.add(new Mesh(keep(new SphereGeometry(40, 48, 32)), keep(sky)));

  const place = (object, lon, lat, distance) => {
    object.position.set(Math.sin(lon) * Math.cos(lat), Math.sin(lat), Math.cos(lon) * Math.cos(lat)).multiplyScalar(distance);
    object.lookAt(0, 0, 0);
    scene.add(object);
  };
  const quad = keep(new PlaneGeometry(1, 1));
  const panel = (material, width, height) => {
    const mesh = new Mesh(quad, material);
    mesh.scale.set(width, height, 1);
    return mesh;
  };
  const light = (r, g, b) => {
    const material = keep(new MeshBasicMaterial({ side: DoubleSide }));
    material.color.setRGB(r, g, b);
    return material;
  };
  // The window: 2 × 3 warm panes between dark glazing bars, up and to the left.
  const panes = new Group();
  const candlelight = light(9, 7.2, 5);
  for (let x = 0; x < 2; x++) {
    for (let y = 0; y < 3; y++) {
      const pane = panel(candlelight, 2.35, 2.35);
      pane.position.set((x - 0.5) * 2.7, (y - 1) * 2.7, 0);
      panes.add(pane);
    }
  }
  place(panes, -0.95, 0.62, 13);
  // A tall cool strip on the right, a wide soft one behind, a low hearth.
  place(panel(light(4.2, 5.4, 7), 1.5, 9), 1.25, 0.18, 13);
  place(panel(light(3, 3.4, 4.2), 9, 3), 2.9, 0.4, 14);
  place(panel(light(3.6, 1.5, 0.55), 5, 1.6), 0.75, -0.42, 14);

  // Fairy lights in three swags all the way round, plus a scatter higher up.
  const count = 210;
  const bulbs = new InstancedMesh(keep(new IcosahedronGeometry(1, 1)), keep(new MeshBasicMaterial()), count);
  const colors = [[16, 9, 3], [15, 2, 2.4], [16, 11, 5], [2, 12, 5], [3, 7, 16], [16, 9, 3]];
  const color = new Color();
  const matrix = new Matrix4();
  for (let i = 0; i < count; i++) {
    const swag = i % 3;
    const lon = (i / count) * TAU + swag * 0.4;
    const sag = Math.abs(Math.sin(lon * (3 + swag)));
    const lat = i % 7 === 0 ? 0.5 + random() * 0.7 : [0.42, 0.02, -0.36][swag] - 0.2 * sag;
    const scale = 0.1 + 0.12 * random();
    matrix.makeScale(scale, scale, scale).setPosition(Math.sin(lon) * Math.cos(lat) * 11, Math.sin(lat) * 11, Math.cos(lon) * Math.cos(lat) * 11);
    bulbs.setMatrixAt(i, matrix);
    bulbs.setColorAt(i, color.setRGB(...colors[i % colors.length]));
  }
  scene.add(bulbs);

  // Compiled against a target like the one PMREM draws into, so they match.
  const probe = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
  renderer.setRenderTarget(probe);
  const linked = renderer.compileAsync(scene, new PerspectiveCamera(90, 1));
  renderer.setRenderTarget(null);
  await linked;
  probe.dispose();

  const pmrem = new PMREMGenerator(renderer);
  const target = pmrem.fromScene(scene, 0, 0.1, 60, { size: compactDevice() ? 256 : 512 });
  pmrem.dispose();
  bulbs.dispose();
  resources.forEach((resource) => resource.dispose());
  return target;
}
