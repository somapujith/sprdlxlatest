// The holiday layer of the orbital scene. The light axis becomes the trunk of
// a cosmic Christmas tree: fairy lights wind down it from a star at the top,
// the baubles (see bauble.js) get caps, bows and a pinch of snow, and aurora,
// snow clouds and falling snow fill the space around them.
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Camera,
  Color,
  CylinderGeometry,
  DataTexture,
  DataUtils,
  DoubleSide,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  HalfFloatType,
  LatheGeometry,
  LineBasicMaterial,
  LineSegments,
  LinearFilter,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NoBlending,
  PlaneGeometry,
  Points,
  RGFormat,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  Shape,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderTarget,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { lcg } from "./timeline";

/** How high the star sits on the light axis (y = 15 − 30t). */
export const STAR_Y = 12.05;

/** How far (in NDC) a cloud deck rises past the camera per station. */
const DECK_TRAVEL = 2.3;

/**
 * Tileable five-octave noise, baked once: two independent fields in R and G,
 * both 0..1. One lookup replaces a whole fbm loop in the fullscreen shaders.
 */
function createNoiseTexture(random, size = 256) {
  const values = new Float32Array(size * size * 2);
  for (let octave = 0; octave < 5; octave++) {
    const cells = 4 << octave;
    const weight = 0.5 ** (octave + 1) / (1 - 0.5 ** 5);
    const lattice = Float32Array.from({ length: cells * cells * 2 }, random);
    const step = cells / size;
    // The blend along x is the same on every row.
    const ease = new Float32Array(size);
    for (let x = 0; x < size; x++) ease[x] = MathUtils.smootherstep((x * step) % 1, 0, 1);
    for (let y = 0, out = 0; y < size; y++) {
      const y0 = Math.floor(y * step);
      const row = y0 * cells * 2;
      const next = ((y0 + 1) % cells) * cells * 2;
      const fy = ease[y];
      for (let x = 0; x < size; x++) {
        const x0 = Math.floor(x * step);
        const a = x0 * 2;
        const b = ((x0 + 1) % cells) * 2;
        for (let c = 0; c < 2; c++) {
          const top = lattice[row + a + c] + (lattice[row + b + c] - lattice[row + a + c]) * ease[x];
          const bottom = lattice[next + a + c] + (lattice[next + b + c] - lattice[next + a + c]) * ease[x];
          values[out++] += (top + (bottom - top) * fy) * weight;
        }
      }
    }
  }
  const texture = new DataTexture(Uint16Array.from(values, DataUtils.toHalfFloat), size, size, RGFormat, HalfFloatType);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// Drawn straight to the far plane, behind everything else in the scene.
const skyVertex = /* glsl */ `
varying vec2 vNdc;
void main() {
  vNdc = position.xy;
  gl_Position = vec4(position.xy, 0.9999, 1.0);
}
`;

const cloudChunk = /* glsl */ `
uniform float uTime;
uniform float uStrength;
uniform float uAspect;
uniform float uMood;
uniform float uDescent;
uniform float uDeck;
uniform vec2 uPointer;
uniform vec3 uBurst;
uniform sampler2D uNoise;
varying vec2 vNdc;
float bump(float x) { return exp(-x * x); }
// A snowball punches a hole that slowly fills back in.
float puncture() {
  if (uBurst.z < 0.0) return 1.0;
  float reach = length((vNdc - uBurst.xy) * vec2(uAspect, 1.0));
  return 1.0 - 0.85 * (1.0 - smoothstep(0.0, 0.5, reach)) * exp(-uBurst.z * 0.9);
}
// Billowed density (x) and moonlight from above (y). coverage 0..1.
vec2 cloud(vec2 q, float coverage) {
  vec2 warp = texture2D(uNoise, q * 0.6 + uTime * 0.0011).rg - 0.5;
  vec2 p = q + warp * 0.10;
  float shape = texture2D(uNoise, p).r;
  float detail = texture2D(uNoise, p * 2.6 + 0.37).g;
  float bank = shape * 0.66 + detail * 0.34;
  float density = smoothstep(0.0, 0.26, bank - mix(0.80, 0.25, coverage));
  float above = texture2D(uNoise, p + vec2(-0.012, 0.045)).r;
  return vec2(density, clamp(0.42 + (shape - above) * 3.0 + (detail - 0.5) * 1.3, 0.0, 1.0));
}
vec3 cloudColor(float light) {
  float dawn = smoothstep(0.6, 0.9, uMood);
  vec3 shade = mix(vec3(0.15, 0.21, 0.32), vec3(0.25, 0.17, 0.25), dawn);
  vec3 lit = mix(vec3(0.74, 0.84, 0.97), vec3(1.00, 0.80, 0.72), dawn);
  return mix(shade, lit, light);
}
`;

// Aurora and cloud decks share one pass. Colours are authored in display space
// and written premultiplied, so the glow adds while the clouds cover.
const skyFragment = /* glsl */ `
uniform float uEnergy;
${cloudChunk}
// One hanging curtain: folds bunch its rays together, the lower hem glows and
// the light trails off upwards. Presence opens gaps so no band spans the sky.
vec3 curtain(vec2 uv, float seed, float base, float slope, vec3 hemColor, vec3 topColor) {
  float t = uTime * 0.0045;
  vec2 slow = texture2D(uNoise, vec2(uv.x * 0.10 + seed * 0.37 + t, seed * 0.21 + t * 1.3)).rg;
  float fold = slow.r - 0.5;
  float hem = base + slope * uv.x + fold * 1.25 + 0.05 * sin(uv.x * 3.1 + uTime * 0.12 + seed);
  float above = uv.y - hem;
  if (above < -0.32) return vec3(0.0);
  // Rays lean together towards a vanishing point high above.
  float rayX = uv.x * (1.0 - above * 0.24) + fold * 1.9;
  vec2 ray = texture2D(uNoise, vec2(rayX * 0.62, seed * 0.13 + t * 2.2)).rg;
  float reach = 0.24 + 0.80 * smoothstep(0.25, 0.75, ray.g);
  float body = smoothstep(-0.20, 0.08, above) * exp(-max(0.0, above) / reach) + 0.45 * bump((above - 0.02) / 0.10);
  float streaks = 0.26 + 1.05 * smoothstep(0.18, 0.86, ray.r);
  float presence = smoothstep(0.30, 0.62, slow.g);
  return mix(hemColor, topColor, smoothstep(0.02, 0.75, above)) * body * streaks * presence;
}
void main() {
  vec2 uv = vec2(vNdc.x * max(uAspect, 0.9), vNdc.y) - uPointer * vec2(0.06, 0.035);
  // Polar green, then ice blue and violet, then a warm Christmas-morning rose.
  float dusk = smoothstep(0.22, 0.5, uMood);
  float dawn = smoothstep(0.6, 0.88, uMood);
  vec3 hemColor = mix(mix(vec3(0.16, 1.00, 0.62), vec3(0.22, 0.86, 1.00), dusk), vec3(1.00, 0.62, 0.42), dawn);
  vec3 topColor = mix(mix(vec3(0.22, 0.46, 1.00), vec3(0.66, 0.30, 1.00), dusk), vec3(0.98, 0.30, 0.56), dawn);
  vec3 glow = curtain(uv, 1.7, 0.10, 0.10, hemColor, topColor);
  glow += curtain(uv * vec2(0.8, 1.0) + vec2(0.7, 0.0), 6.1, 0.42, -0.12, mix(hemColor, topColor, 0.45), topColor) * 0.8;
  #ifndef COMPACT
    glow += curtain(uv * vec2(1.35, 1.0) - vec2(0.4, 0.0), 11.3, -0.14, 0.05, hemColor, mix(hemColor, topColor, 0.6)) * 0.5;
  #endif
  float copySide = mix(0.36, 1.0, smoothstep(-0.65, 0.25, vNdc.x));
  float power = 0.92 + 0.08 * sin(uTime * 0.31) + uEnergy * 0.6;
  if (uBurst.z >= 0.0) {
    float reach = length((vNdc - uBurst.xy) * vec2(uAspect, 1.0));
    power += 1.6 * bump((reach - uBurst.z * 0.75) / 0.2) * exp(-uBurst.z * 1.5);
  }
  glow *= copySide * power * 0.50;
  glow = 1.0 - exp(-glow * 1.25);

  // Decks rise past the camera, one per station: at rest a sea of cloud lies
  // along the bottom of the frame, and between ventures you drop through it.
  vec2 view = vec2(vNdc.x * max(uAspect, 0.8), vNdc.y) + uPointer * 0.05;
  float rise = uDeck * ${DECK_TRAVEL.toFixed(1)};
  float deck = max(bump((vNdc.y + 0.90 - rise) / 0.46), bump((vNdc.y + 0.90 + ${DECK_TRAVEL.toFixed(1)} - rise) / 0.46));
  vec2 q = vec2(view.x + uTime * 0.012, view.y - uDescent * ${DECK_TRAVEL.toFixed(1)}) * vec2(0.23, 0.34);
  vec2 bank = cloud(q, deck);
  float cover = bank.x * (0.20 + 0.80 * deck);
  #ifndef COMPACT
    // A second, more distant deck moves at half speed for parallax.
    float farDeck = bump((vNdc.y + 0.62 - fract(uDescent * 0.5) * ${DECK_TRAVEL.toFixed(1)}) / 0.30);
    if (farDeck > 0.02) {
      float veil = texture2D(uNoise, vec2(view.x - uTime * 0.006, view.y * 2.3 - uDescent * 2.6) * 0.26 + 0.61).g;
      cover = max(cover, smoothstep(0.38, 0.85, veil + farDeck * 0.16) * farDeck * 0.5);
    }
  #endif
  cover *= mix(0.42, 1.0, smoothstep(-0.75, 0.15, vNdc.x)) * puncture() * 0.80;
  vec3 color = cloudColor(bank.y) + glow * 0.35;

  vec3 light = glow * (1.0 - cover * 0.8) + color * cover;
  float lightMax = max(max(glow.r, glow.g), glow.b);
  gl_FragColor = vec4(light, 1.0 - (1.0 - cover) * (1.0 - lightMax * 0.9));
}
`;

// Both layers are soft, so they are painted small and stretched over the frame.
const stretchFragment = /* glsl */ `
uniform sampler2D uLayer;
uniform float uStrength;
varying vec2 vNdc;
void main() {
  vec4 layer = texture2D(uLayer, vNdc * 0.5 + 0.5) * uStrength;
  if (layer.a < 0.003) discard;
  // Breaks up 8-bit steps in the long, dark gradients.
  float dither = (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 200.0;
  gl_FragColor = vec4(layer.rgb + dither, layer.a);
}
`;

// Mist in front of the ornaments, only while travelling between stations.
const mistFragment = /* glsl */ `
${cloudChunk}
void main() {
  float centre = -2.2 + uDeck * 4.4;
  float deck = bump((vNdc.y - centre) / 0.72);
  vec2 q = vec2(vNdc.x * max(uAspect, 0.8) + uPointer.x * 0.16 + uTime * 0.03, vNdc.y - uDescent * 4.4) * vec2(0.13, 0.22) + 0.23;
  vec2 bank = cloud(q, deck * 0.86);
  float alpha = bank.x * deck * mix(0.30, 0.66, smoothstep(-0.7, 0.2, vNdc.x)) * puncture();
  gl_FragColor = vec4(cloudColor(bank.y) * alpha, alpha);
}
`;

const snowVertex = /* glsl */ `
attribute vec3 aSeed;
uniform float uTime;
uniform float uPixelRatio;
uniform float uAspect;
uniform float uStrength;
uniform vec2 uPointer;
uniform vec3 uBurst;
varying float vAlpha;
varying float vSoft;
varying float vCrystal;
varying float vSpin;
void main() {
  // A box of snow that wraps around the camera, so scrolling flies through it.
  vec3 box = vec3(30.0, 19.0, 21.0);
  vec3 centre = cameraPosition + vec3(0.0, 0.0, -12.0);
  float phase = aSeed.y * 6.2831853;
  vec3 p = position * box;
  p.y -= uTime * (0.55 + aSeed.z * 0.75);
  p.x += uTime * 0.22 + sin(uTime * 0.55 + phase) * 0.42;
  p.z += cos(uTime * 0.4 + phase) * 0.3;
  p = mod(p - centre + box * 0.5, box) - box * 0.5 + centre;
  vec4 view = viewMatrix * vec4(p, 1.0);
  vec4 clip = projectionMatrix * view;
  float depth = max(0.1, -view.z);
  vec2 ndc = clip.xy / clip.w;

  // The pointer parts the snow; a snowball throws it outwards.
  vec2 away = (ndc - uPointer) * vec2(uAspect, 1.0);
  float near = exp(-dot(away, away) * 9.0);
  ndc += normalize(away + 0.0001) * near * 0.09 / vec2(uAspect, 1.0);
  float flash = 0.0;
  if (uBurst.z >= 0.0) {
    vec2 out2 = (ndc - uBurst.xy) * vec2(uAspect, 1.0);
    float ring = exp(-pow((length(out2) - uBurst.z * 0.75) / 0.16, 2.0)) * exp(-uBurst.z * 1.5);
    ndc += normalize(out2 + 0.0001) * ring * 0.2 / vec2(uAspect, 1.0);
    flash = ring;
  }
  clip.xy = ndc * clip.w;
  gl_Position = clip;
  float size = (0.05 + aSeed.x * aSeed.x * 0.085) * (1.0 + flash);
  // One flake in fourteen is a real six-armed crystal once it is close enough.
  float crystal = step(0.93, aSeed.z);
  size *= 1.0 + crystal * 1.3;
  gl_PointSize = clamp(size * 1080.0 * uPixelRatio / depth, 1.2, 38.0 * uPixelRatio);
  vCrystal = crystal * smoothstep(12.0, 17.0, gl_PointSize / uPixelRatio);
  vSpin = phase + uTime * (aSeed.x - 0.5) * 1.4;
  float copySide = mix(0.5, 1.0, smoothstep(-0.7, 0.1, ndc.x));
  vSoft = 1.0 - smoothstep(1.5, 5.0, depth);
  vAlpha = smoothstep(1.2, 3.0, depth) * (1.0 - smoothstep(15.0, 22.5, depth)) * (0.45 + 0.5 * aSeed.x + flash) * uStrength * copySide;
}
`;

const snowFragment = /* glsl */ `
varying float vAlpha;
varying float vSoft;
varying float vCrystal;
varying float vSpin;
void main() {
  vec2 p = (gl_PointCoord - 0.5) * 2.0;
  float radius = length(p);
  float flake = (1.0 - smoothstep(mix(0.25, 0.0, vSoft), 1.0, radius)) * mix(0.9, 0.4, vSoft);
  if (vCrystal > 0.0) {
    float angle = abs(mod(atan(p.y, p.x) + vSpin, 1.0471976) - 0.5235988);
    vec2 arm = radius * vec2(cos(angle), sin(angle));
    float ice = max(1.0 - smoothstep(0.05, 0.13, arm.y), 1.0 - smoothstep(0.20, 0.30, arm.x));
    // Two pairs of side branches at 60 degrees to each arm.
    vec2 fork = vec2(arm.x - 0.36, arm.y) * mat2(0.5, -0.866, 0.866, 0.5);
    vec2 tip = vec2(arm.x - 0.60, arm.y) * mat2(0.5, -0.866, 0.866, 0.5);
    ice = max(ice, (1.0 - smoothstep(0.05, 0.13, abs(fork.y))) * step(0.0, fork.x) * step(fork.x, 0.40));
    ice = max(ice, (1.0 - smoothstep(0.05, 0.12, abs(tip.y))) * step(0.0, tip.x) * step(tip.x, 0.26));
    ice *= 1.0 - smoothstep(0.86, 0.98, radius);
    flake = mix(flake, ice * 0.95 + 0.10 * (1.0 - smoothstep(0.0, 1.0, radius)), vCrystal);
  }
  float alpha = flake * vAlpha;
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(0.93, 0.965, 1.0, alpha);
  #include <colorspace_fragment>
}
`;

const bulbVertex = /* glsl */ `
attribute vec3 aColor;
attribute float aIndex;
uniform float uTime;
uniform float uStrength;
uniform float uPixelRatio;
uniform float uEnergy;
uniform float uSize;
uniform vec2 uPointer;
varying vec3 vColor;
varying float vPower;
void main() {
  vec4 view = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * view;
  float chase = 0.5 + 0.5 * sin(uTime * 2.3 - aIndex * 0.62);
  float twinkle = 0.5 + 0.5 * sin(uTime * (1.4 + fract(aIndex * 0.618) * 2.6) + aIndex * 4.1);
  vPower = (0.36 + 0.4 * pow(chase, 3.0) + 0.24 * twinkle + uEnergy * 0.9) * uStrength;
  // Bulbs warm up as the pointer passes them.
  vec2 away = (gl_Position.xy / gl_Position.w - uPointer) * vec2(projectionMatrix[1][1] / projectionMatrix[0][0], 1.0);
  vPower += exp(-dot(away, away) * 22.0) * 0.9 * uStrength;
  // Mostly small bulbs with the odd large one.
  float grade = fract(aIndex * 0.7549);
  float bulb = 0.62 + 0.5 * grade * grade + 0.75 * step(0.88, fract(aIndex * 0.3819));
  gl_PointSize = clamp(uSize * bulb * uPixelRatio * (0.75 + 0.4 * vPower) / max(1.0, -view.z), 2.0, 90.0);
  vColor = aColor;
}
`;

const bulbFragment = /* glsl */ `
varying vec3 vColor;
varying float vPower;
void main() {
  float radius = length(gl_PointCoord - 0.5) * 2.0;
  float core = 1.0 - smoothstep(0.09, 0.24, radius);
  float halo = (exp(-radius * radius * 9.0) * 0.6 + exp(-radius * 3.6) * 0.3) * (1.0 - smoothstep(0.6, 1.0, radius));
  float hot = 1.0 - smoothstep(0.0, 0.13, radius);
  vec3 color = mix(vColor, vec3(1.0, 0.97, 0.9), hot * 0.55);
  float glass = min(1.0, core * (0.35 + vPower));
  float glow = halo * vPower;
  if (glass + glow < 0.004) discard;
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
  // Premultiplied: the glass covers what's behind it, so its colour stays true
  // against the aurora, while the halo mostly adds.
  gl_FragColor = vec4(gl_FragColor.rgb * min(1.0, glass + glow), min(1.0, glass + glow * 0.45));
}
`;

const flareFragment = /* glsl */ `
uniform float uTime;
uniform float uStrength;
uniform float uEnergy;
varying vec2 vUv;
void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float radius = length(p);
  float angle = atan(p.y, p.x);
  float glow = exp(-radius * radius * 13.0) * 0.34 + exp(-radius * 4.2) * 0.34;
  float cross4 = exp(-abs(p.x) * 46.0) * exp(-abs(p.y) * 3.2) + exp(-abs(p.y) * 46.0) * exp(-abs(p.x) * 3.6);
  float rays = pow(0.5 + 0.5 * sin(angle * 9.0 + uTime * 0.35), 5.0) * exp(-radius * 4.4) * 0.35;
  float amount = (glow + cross4 * 0.75 + rays) * (1.0 - smoothstep(0.75, 1.0, radius)) * uStrength;
  amount *= 0.88 + 0.12 * sin(uTime * 1.9) + uEnergy * 0.6;
  if (amount < 0.004) discard;
  gl_FragColor = vec4(mix(vec3(1.0, 0.66, 0.24), vec3(1.0, 0.95, 0.8), smoothstep(0.1, 0.6, glow)), min(1.0, amount));
  #include <colorspace_fragment>
}
`;

const BULB_COLORS = ["#ffc561", "#ff3b4e", "#ffd98f", "#2fe08a", "#ffc561", "#6fc4ff"].map((color) => new Color(color));

const WARM_COLORS = ["#ffd08a", "#ffe3b8", "#ffbe68"].map((color) => new Color(color));

/** Points along a helix with cycling bulb colours. Shared with the big tree. */
export function createBulbs(count, place, size = 420, palette = BULB_COLORS) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const indices = new Float32Array(count);
  const point = new Vector3();
  for (let i = 0; i < count; i++) {
    place(i / (count - 1), point);
    point.toArray(positions, i * 3);
    palette[i % palette.length].toArray(colors, i * 3);
    indices[i] = i;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("aColor", new BufferAttribute(colors, 3));
  geometry.setAttribute("aIndex", new BufferAttribute(indices, 1));
  const uniforms = { uTime: { value: 0 }, uStrength: { value: 1 }, uPixelRatio: { value: 1 }, uEnergy: { value: 0 }, uSize: { value: size }, uPointer: { value: new Vector2(9, 9) } };
  const material = new ShaderMaterial({
    uniforms,
    vertexShader: bulbVertex,
    fragmentShader: bulbFragment,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    toneMapped: false,
  });
  const points = new Points(geometry, material);
  points.frustumCulled = false;
  points.raycast = () => {};
  points.onBeforeRender = (renderer) => {
    uniforms.uPixelRatio.value = renderer.getPixelRatio();
  };
  return { points, uniforms };
}

/** Faceted golden star with a lens flare, for the top of either tree. */
export function createStar(radius) {
  const shape = new Shape();
  for (let i = 0; i < 10; i++) {
    const angle = Math.PI / 2 + (i * Math.PI) / 5;
    const reach = i % 2 ? radius * 0.42 : radius;
    shape[i ? "lineTo" : "moveTo"](Math.cos(angle) * reach, Math.sin(angle) * reach);
  }
  shape.closePath();
  const geometry = new ExtrudeGeometry(shape, { depth: radius * 0.04, bevelEnabled: true, bevelThickness: radius * 0.2, bevelSize: radius * 0.16, bevelOffset: -radius * 0.16, bevelSegments: 1 });
  geometry.translate(0, 0, -radius * 0.02);
  const material = new MeshStandardMaterial({ color: "#ffcf6b", emissive: "#ff9d1f", emissiveIntensity: 0.75, metalness: 0.75, roughness: 0.24, flatShading: true });
  const root = new Group();
  const body = new Mesh(geometry, material);
  const uniforms = { uTime: { value: 0 }, uStrength: { value: 1 }, uEnergy: { value: 0 } };
  const flare = new Mesh(
    new PlaneGeometry(radius * 9, radius * 9),
    new ShaderMaterial({
      uniforms,
      // Billboard: always faces the camera whatever the parent does.
      vertexShader: /* glsl */ `varying vec2 vUv;
        void main(){vUv=uv;vec4 c=modelViewMatrix*vec4(0.,0.,0.,1.);c.xy+=position.xy;gl_Position=projectionMatrix*c;}`,
      fragmentShader: flareFragment,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: AdditiveBlending,
      side: DoubleSide,
      toneMapped: false,
    }),
  );
  body.raycast = flare.raycast = () => {};
  root.add(body, flare);
  return { root, body, material, uniforms };
}

/* ------------------------------------------------- caps, bows and snow */

/** A little snow settled around the cap: thin, lumpy, with a soft lobed rim. */
function snowDriftGeometry(radiusAt, random, around, rings) {
  const phases = Array.from({ length: 5 }, () => random() * Math.PI * 2);
  const rim = (phi) =>
    0.36 +
    0.06 * Math.sin(2 * phi + phases[0]) +
    0.045 * Math.sin(3 * phi + phases[1]) +
    0.03 * Math.sin(7 * phi + phases[2]) +
    0.07 * (0.5 + 0.5 * Math.sin(5 * phi + phases[3])) ** 3;
  const positions = [0, radiusAt(0, 1, 0) + 0.05, 0];
  const edges = [0];
  const index = [];
  for (let ring = 1; ring <= rings; ring++) {
    // Rings crowd towards the rim, where the profile rounds over and tucks in.
    const s = 1 - (1 - ring / rings) ** 1.7;
    for (let i = 0; i < around; i++) {
      const phi = (i / around) * Math.PI * 2;
      const theta = rim(phi) * s;
      const x = Math.sin(theta) * Math.cos(phi);
      const y = Math.cos(theta);
      const z = Math.sin(theta) * Math.sin(phi);
      const lump = 0.016 * Math.sin(13 * x + phases[4]) * Math.sin(12 * z + phases[2]) + 0.008 * Math.sin(27 * x) * Math.sin(25 * z + phases[1]);
      const depth = ring === rings ? -0.03 : (0.052 + lump) * Math.sqrt(1 - s ** 4);
      const radius = radiusAt(x, y, z) + depth;
      positions.push(x * radius, y * radius, z * radius);
      edges.push(s);
      const here = 1 + (ring - 1) * around + i;
      const next = 1 + (ring - 1) * around + ((i + 1) % around);
      if (ring === 1) index.push(0, next, here);
      else index.push(here - around, next - around, here, next - around, next, here);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("aEdge", new Float32BufferAttribute(edges, 1));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Fresh snow: soft bumps, blue shade, moving glints, and a ragged melt. */
function createSnowMaterial(noise, time) {
  const melt = { value: 0 };
  const material = new MeshStandardMaterial({ name: "Fresh snow", color: "#dfe9f7", roughness: 0.94, metalness: 0, envMapIntensity: 0.5 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uNoise: { value: noise }, uTime: time, uMelt: melt });
    shader.vertexShader =
      "attribute float aEdge;\nvarying float vEdge;\nvarying vec3 vSnowPosition;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nvEdge = aEdge;\nvSnowPosition = position;");
    shader.fragmentShader =
      "uniform sampler2D uNoise;\nuniform float uTime;\nuniform float uMelt;\nuniform mat3 normalMatrix;\nvarying float vEdge;\nvarying vec3 vSnowPosition;\n" +
      shader.fragmentShader
        .replace(
          "#include <normal_fragment_maps>",
          /* glsl */ `#include <normal_fragment_maps>
        vec2 snowUv = vSnowPosition.xz * 0.55 + vSnowPosition.y * 0.13;
        float snowHeight = texture2D(uNoise, snowUv).r;
        if (snowHeight + (1.0 - vEdge) * 0.5 < uMelt * 1.35) discard;
        vec2 snowSlope = vec2(texture2D(uNoise, snowUv + vec2(0.012, 0.0)).r, texture2D(uNoise, snowUv + vec2(0.0, 0.012)).r) - snowHeight;
        normal = normalize(normal - normalMatrix * vec3(snowSlope.x, 0.0, snowSlope.y) * 9.0);`,
        )
        .replace(
          "#include <emissivemap_fragment>",
          /* glsl */ `#include <emissivemap_fragment>
        vec3 snowCell = floor(vSnowPosition * 62.0);
        float snowSeed = fract(sin(dot(snowCell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        float snowGlint = pow(max(0.0, sin(snowSeed * 251.0 + uTime * 0.9 + dot(vViewPosition, vec3(1.7, 1.1, 0.6)))), 24.0) * step(0.90, snowSeed);
        // Light scattering inside the drift keeps the shaded side blue, not grey.
        totalEmissiveRadiance += vec3(0.045, 0.075, 0.14) + vec3(0.05, 0.08, 0.13) * vEdge * vEdge + vec3(0.85, 0.94, 1.0) * snowGlint * 1.3;`,
        );
  };
  material.customProgramCacheKey = () => "fresh-snow-v1";
  return { material, melt };
}

/** Brass cap, stem and loop in one piece: domed top, fine ribs, scalloped skirt. */
function capGeometry() {
  const profile = [
    [0.001, 0.142], [0.045, 0.14], [0.085, 0.131], [0.115, 0.115], [0.128, 0.098], [0.131, 0.09],
    [0.136, 0.084], [0.137, 0.02], [0.142, -0.02], [0.152, -0.055], [0.146, -0.057], [0.13, -0.02],
  ].map(([x, y]) => new Vector2(x, y));
  const collar = new LatheGeometry(profile, 96);
  const position = collar.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const flute = 1 + 0.028 * Math.cos(Math.atan2(z, x) * 16) * MathUtils.smoothstep(0.1 - y, 0, 0.05);
    position.setXYZ(i, x * flute, y, z * flute);
  }
  collar.computeVertexNormals();
  const parts = [collar, new CylinderGeometry(0.02, 0.026, 0.05, 12).translate(0, 0.155, 0), new TorusGeometry(0.056, 0.0095, 10, 36).translate(0, 0.226, 0)];
  const merged = mergeGeometries(parts);
  parts.forEach((part) => part.dispose());
  return merged;
}

/** A satin bow: two loops, two notched tails and a knot, facing +z. */
function bowGeometry() {
  const positions = [];
  const index = [];
  const strip = (steps, place) => {
    const base = positions.length / 3;
    for (let i = 0; i <= steps; i++) {
      const { x, y, z, half, slant = 0 } = place(i / steps);
      positions.push(x - slant, y + half, z, x, y, z + 0.012, x + slant, y - half, z);
      if (i === steps) break;
      const a = base + i * 3;
      for (const k of [0, 1]) index.push(a + k, a + k + 1, a + k + 3, a + k + 1, a + k + 4, a + k + 3);
    }
  };
  for (const side of [-1, 1]) {
    strip(26, (t) => {
      const out = Math.sin(Math.PI * t);
      return { x: side * 0.215 * out, y: 0.045 * out + 0.02 * Math.sin(2 * Math.PI * t), z: 0.06 * Math.sin(2 * Math.PI * t), half: 0.018 + 0.052 * out ** 1.5 };
    });
    strip(12, (t) => ({ x: side * (0.012 + 0.15 * t + 0.018 * Math.sin(t * 6)), y: -0.24 * t, z: 0.03 + 0.03 * Math.sin(t * 5 + side), half: 0.012, slant: 0.018 + 0.026 * t }));
  }
  // The knot: a small rounded wrap across the middle.
  strip(10, (t) => ({ x: 0.03 * Math.cos(Math.PI * t), y: 0, z: 0.058 + 0.022 * Math.sin(Math.PI * t), half: 0.034 }));
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** The thread it hangs by, fading out upwards. */
function threadGeometry() {
  const geometry = new PlaneGeometry(0.013, 1.5, 1, 6).translate(0, 0.75, 0);
  const position = geometry.getAttribute("position");
  const colors = [];
  for (let i = 0; i < position.count; i++) colors.push(1, 0.82, 0.5, 0.8 * (1 - position.getY(i) / 1.5) ** 1.4);
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 4));
  return geometry;
}

/* ------------------------------------------------------------ tree trunk */

/** Evergreen needles bristling around each strand, a few of them frosted. */
function garlandGeometry(strands, perStrand, random) {
  const positions = [];
  const colors = [];
  const at = new Vector3();
  const tangent = new Vector3();
  const lean = new Vector3();
  const dark = new Color("#0b3324");
  const green = new Color("#2c8a60");
  const frost = new Color("#a9d6d2");
  for (const strand of strands) {
    for (let i = 0; i < perStrand; i++) {
      const t = (i + random()) / perStrand;
      strand(t, at);
      strand(Math.min(1, t + 0.0004), tangent).sub(at).normalize();
      lean.set(random() - 0.5, random() - 0.62, random() - 0.5).normalize().addScaledVector(tangent, 0.7).normalize();
      const length = 0.05 + 0.085 * random();
      positions.push(at.x, at.y, at.z, at.x + lean.x * length, at.y + lean.y * length, at.z + lean.z * length);
      const tip = random() < 0.16 ? frost : green;
      const shade = 0.55 + 0.45 * random();
      colors.push(dark.r, dark.g, dark.b, tip.r * shade, tip.g * shade, tip.b * shade);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  return geometry;
}

/** Soft column of warm light down the axis; turns to face the camera. */
function createTrunkGlow(top, bottom) {
  const uniforms = { uTime: { value: 0 }, uStrength: { value: 1 }, uEnergy: { value: 0 } };
  const glow = new Mesh(
    new PlaneGeometry(2.6, top - bottom).translate(0, (top + bottom) / 2, 0),
    new ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `varying vec2 vUv; varying float vHeight;
        void main(){vUv=uv;vHeight=position.y;vec4 c=modelViewMatrix*vec4(0.,position.y,0.,1.);c.x+=position.x;gl_Position=projectionMatrix*c;}`,
      fragmentShader: /* glsl */ `
        uniform float uTime,uStrength,uEnergy; varying vec2 vUv; varying float vHeight;
        void main(){
          float across=(vUv.x-.5)*2.;
          float column=exp(-across*across*9.)*.55+exp(-across*across*70.)*.45;
          column*=1.-smoothstep(.7,1.,abs(across));
          // Slow pulses of light run down from the star.
          float flow=.62+.38*sin(vHeight*1.9+uTime*.8)*sin(vHeight*.7+uTime*.35);
          float ends=smoothstep(0.,.05,vUv.y)*smoothstep(0.,.03,1.-vUv.y);
          float amount=column*flow*ends*uStrength*(.17+uEnergy*.25);
          if(amount<.003) discard;
          gl_FragColor=vec4(1.,.72,.40,amount);
        }`,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      toneMapped: false,
    }),
  );
  glow.name = "Trunk glow";
  glow.frustumCulled = false;
  glow.raycast = () => {};
  glow.renderOrder = -6;
  return { glow, uniforms };
}

/* ---------------------------------------------------------------- factory */

const CAP_SCALE = 1.08;

/**
 * @param meteors  bauble roots from createBauble(); they gain a brass cap, a bow
 *                 and a little snow. Call after their radii have been measured.
 */
export function createWinter({ meteors, lastStationY, compact, starY = STAR_Y }) {
  const root = new Group();
  root.name = "Winter sky";
  const trunk = new Group();
  trunk.name = "Tree trimmings";
  const random = lcg(20261224);
  const noise = createNoiseTexture(random);

  const shared = {
    uTime: { value: 0 },
    uAspect: { value: 1 },
    uPixelRatio: { value: 1 },
    uStrength: { value: 1 },
    uMood: { value: 0 },
    uEnergy: { value: 0 },
    uDescent: { value: 0 },
    uDeck: { value: 0 },
    uPointer: { value: new Vector2() },
    uBurst: { value: new Vector3(0, 0, -1) },
    uNoise: { value: noise },
  };

  /** A soft fullscreen layer: painted into a small target, then stretched. */
  const quad = new PlaneGeometry(2, 2);
  const softLayer = (name, fragmentShader, order, depthTest) => {
    const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
    const painter = new Mesh(
      quad,
      new ShaderMaterial({
        name,
        uniforms: shared,
        defines: compact ? { COMPACT: "" } : {},
        vertexShader: skyVertex,
        fragmentShader,
        blending: NoBlending,
        depthWrite: false,
        depthTest: false,
        toneMapped: false,
      }),
    );
    const strength = { value: 0 };
    const mesh = new Mesh(
      quad,
      new ShaderMaterial({
        name: `${name}, stretched`,
        uniforms: { uLayer: { value: target.texture }, uStrength: strength },
        vertexShader: skyVertex,
        fragmentShader: stretchFragment,
        transparent: true,
        premultipliedAlpha: true,
        depthWrite: false,
        depthTest,
        toneMapped: false,
      }),
    );
    mesh.name = name;
    mesh.raycast = () => {};
    mesh.renderOrder = order;
    painter.frustumCulled = mesh.frustumCulled = false;
    const scene = new Scene();
    scene.add(painter);
    root.add(mesh);
    return { mesh, scene, target, strength, painter };
  };
  const sky = softLayer("Aurora and snow clouds", skyFragment, -40, true);
  const mist = softLayer("Passing mist", mistFragment, 15, false);
  const layers = [sky, mist];
  const layerCamera = new Camera();
  // CSS pixels per painted pixel, and what the last painting showed.
  let grain = 2;
  const painted = { time: -1, descent: -1 };

  const count = compact ? 420 : 1100;
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 3);
  for (let i = 0; i < count * 3; i++) {
    positions[i] = random();
    seeds[i] = random();
  }
  const snowGeometry = new BufferGeometry();
  snowGeometry.setAttribute("position", new BufferAttribute(positions, 3));
  snowGeometry.setAttribute("aSeed", new BufferAttribute(seeds, 3));
  const snowfall = new Points(
    snowGeometry,
    new ShaderMaterial({ uniforms: shared, vertexShader: snowVertex, fragmentShader: snowFragment, transparent: true, depthWrite: false, toneMapped: false }),
  );
  snowfall.name = "Volumetric snowfall";
  snowfall.frustumCulled = false;
  snowfall.raycast = () => {};
  snowfall.renderOrder = 20;
  snowfall.onBeforeRender = (renderer) => {
    shared.uPixelRatio.value = renderer.getPixelRatio();
  };
  root.add(snowfall);

  // Two garlands wind down the trunk in opposite directions, swelling and
  // tightening like tiers of boughs: colours one way, small warm lights the other.
  const top = starY - 0.4;
  const bottom = lastStationY - 4;
  const span = top - bottom;
  const strand = (turn, phase, reach) => (t, target) => {
    const fromTop = starY - top + span * t;
    const tier = 0.86 + 0.16 * Math.sin(fromTop * 2.1 + phase * 0.4);
    const radius = Math.min(0.6, 0.06 + fromTop * 0.2) * tier * reach;
    const angle = phase + t * span * turn;
    return target.set(Math.cos(angle) * radius, top - span * t, Math.sin(angle) * radius);
  };
  const strands = [strand(2.3, 0, 1), strand(-2.3, 1.9, 0.9)];
  const bulbs = createBulbs(compact ? 170 : 290, strands[0], compact ? 340 : 400);
  const warmBulbs = createBulbs(compact ? 130 : 240, strands[1], compact ? 230 : 260, WARM_COLORS);
  const garland = new LineSegments(
    garlandGeometry(strands, compact ? 1100 : 3200, random),
    new LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false }),
  );
  garland.name = "Evergreen garland";
  garland.frustumCulled = false;
  garland.raycast = () => {};
  garland.renderOrder = -5;
  const { glow: trunkGlow, uniforms: trunkUniforms } = createTrunkGlow(starY, bottom);
  trunk.add(trunkGlow, garland, bulbs.points, warmBulbs.points);

  const star = createStar(compact ? 0.5 : 0.4);
  star.root.position.y = starY;
  trunk.add(star.root);

  // Trimmings, one set per bauble: a brass cap flush on its top, a satin bow
  // and thread, and a pinch of snow around the collar.
  const brass = new MeshStandardMaterial({ color: "#e6b355", metalness: 1, roughness: 0.2, envMapIntensity: 1.6 });
  const thread = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true });
  const capShape = capGeometry();
  const bowShape = bowGeometry();
  const threadShape = threadGeometry();
  const trims = meteors.map((meteor) => {
    const { radiusAt, ribbon } = meteor.userData;
    const { material, melt } = createSnowMaterial(noise, shared.uTime);
    const snow = new Mesh(snowDriftGeometry(radiusAt, random, compact ? 48 : 72, compact ? 9 : 14), material);
    const cap = new Mesh(capShape, brass);
    const tied = new Group();
    const bow = new Mesh(bowShape, new MeshStandardMaterial({ name: "Satin", color: ribbon, metalness: 0.25, roughness: 0.38, envMapIntensity: 1.3, side: DoubleSide }));
    const string = new Mesh(threadShape, thread);
    bow.position.set(0, 0.165, 0.055);
    string.position.y = 0.28;
    tied.add(bow, string);
    cap.add(tied);
    for (const mesh of [snow, cap, bow, string]) {
      mesh.raycast = () => {};
      mesh.frustumCulled = false;
    }
    const group = new Group();
    group.name = "Cap, bow and snow";
    group.add(snow, cap);
    return { group, snow, cap, tied, bow, melt, seat: radiusAt(0, 1, 0) + 0.035 };
  });

  return {
    root,
    /** Hangs the lights on the axis and the trimmings on the baubles. */
    attach(axis) {
      axis.add(trunk);
      trims.forEach(({ group }, i) => meteors[i].add(group));
      return () => {
        axis.remove(trunk);
        trims.forEach(({ group }, i) => meteors[i].remove(group));
      };
    },
    /** Compiles the layer shaders; the rest compiles with the main scene. */
    compile(renderer) {
      renderer.setRenderTarget(sky.target);
      const pending = layers.map(({ scene }) => renderer.compileAsync(scene, layerCamera));
      renderer.setRenderTarget(null);
      return Promise.all(pending);
    },
    /**
     * Paints the soft layers. Call right before the main render: they refresh
     * about 30 times a second, or every frame while the camera is moving.
     */
    paint(renderer, width, height) {
      if (!root.visible) return;
      const w = Math.max(1, Math.round(width / grain));
      const h = Math.max(1, Math.round(height / grain));
      const resized = sky.target.width !== w || sky.target.height !== h;
      const moving = Math.abs(shared.uDescent.value - painted.descent) > 1e-4 || shared.uBurst.value.z >= 0 || shared.uEnergy.value > 0.02;
      const age = Math.abs(shared.uTime.value - painted.time);
      if (!resized && !moving && age < 0.03) return;
      painted.time = shared.uTime.value;
      painted.descent = shared.uDescent.value;
      shared.uAspect.value = Math.max(0.1, width / height);
      for (const { mesh, scene, target } of layers) {
        if (!mesh.visible) continue;
        target.setSize(w, h);
        renderer.setRenderTarget(target);
        renderer.render(scene, layerCamera);
      }
      renderer.setRenderTarget(null);
    },
    /** Lighter weather for devices that already had to lower their resolution. */
    setDetail(dpr) {
      grain = dpr > 1 ? 2 : 3;
      snowGeometry.setDrawRange(0, Math.round(count * (dpr > 1 ? 1 : dpr > 0.9 ? 0.8 : 0.6)));
    },
    /** Flash of light through the garland, star and aurora (0..1). */
    kick(amount = 1) {
      shared.uEnergy.value = Math.max(shared.uEnergy.value, amount);
    },
    /**
     * @param open  0..1 petals opening: the snow melts back and the cap lifts off
     * @param heat  0..1 re-entry heat, which melts the snow the same way
     */
    setCap(index, open, heat = 0) {
      const { group, cap, tied, melt, seat } = trims[index];
      const meteor = meteors[index];
      const gone = Math.max(MathUtils.smoothstep(open, 0, 0.3), heat);
      group.visible = gone < 0.99;
      if (!group.visible) return;
      melt.value = gone;
      cap.position.y = seat + 0.25 * gone;
      // The bow hangs from the thread, so it stays put while the ball turns.
      tied.rotation.y = -meteor.rotation.y;
      cap.scale.setScalar(CAP_SCALE * Math.max(0.01, 1 - gone));
    },
    update({ time, dt, pointer, burst, strength, treeStrength, progress, station }) {
      shared.uTime.value = time;
      shared.uStrength.value = MathUtils.clamp(strength, 0, 1);
      shared.uMood.value = progress;
      shared.uDescent.value = station;
      shared.uDeck.value = station - Math.floor(station);
      shared.uPointer.value.set(pointer.x, pointer.y);
      if (burst && burst.age >= 0 && burst.age < 3) shared.uBurst.value.set(burst.x, burst.y, burst.age);
      else shared.uBurst.value.z = -1;
      shared.uEnergy.value = MathUtils.damp(shared.uEnergy.value, 0, 1.9, dt);
      root.visible = strength > 0.001;
      sky.strength.value = shared.uStrength.value;
      mist.strength.value = shared.uStrength.value * treeStrength;
      mist.mesh.visible = mist.strength.value > 0.01 && shared.uDeck.value > 0.1 && shared.uDeck.value < 0.9;
      for (const uniforms of [bulbs.uniforms, warmBulbs.uniforms, star.uniforms, trunkUniforms]) {
        uniforms.uTime.value = time;
        uniforms.uStrength.value = treeStrength;
        uniforms.uEnergy.value = shared.uEnergy.value;
        uniforms.uPointer?.value.copy(shared.uPointer.value);
      }
      trunk.visible = treeStrength > 0.002;
      garland.material.opacity = 0.85 * treeStrength;
      // Sways rather than spins, and faces the viewer however the axis turns.
      star.body.rotation.y = 0.6 * Math.sin(0.5 * time) - (trunk.parent?.rotation.y ?? 0);
      star.body.scale.setScalar(Math.max(0.001, treeStrength));
    },
    dispose() {
      for (const { painter, target } of layers) {
        painter.material.dispose();
        target.dispose();
      }
      const parts = [sky.mesh, mist.mesh, snowfall, bulbs.points, warmBulbs.points, garland, trunkGlow, star.body, ...star.root.children, ...trims.flatMap((trim) => [trim.snow, trim.bow])];
      for (const object of parts) {
        object.geometry.dispose();
        object.material.dispose();
      }
      [noise, capShape, bowShape, threadShape, brass, thread].forEach((resource) => resource.dispose());
    },
  };
}
