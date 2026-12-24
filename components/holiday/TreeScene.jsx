"use client";

// The light-up tree: a snow-dusted fir in a dark clearing. It charges from the
// ground up while `control.holding` is true and ignites at full power; the
// light then spreads to the forest behind it. Once lit it takes ornaments
// wherever you tap it, fireworks wherever you tap the sky, and it keeps one
// gift per venture underneath.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Camera,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  LinearMipmapLinearFilter,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhongMaterial,
  Object3D,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
  Vector4,
  WebGLRenderTarget,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { projects } from "@/data/projects";
import { sound } from "@/lib/holiday/sound";
import { lcg } from "@/lib/scene/timeline";
import { createStar } from "@/lib/scene/winter";

const HEIGHT = 5.1; // tip of the tree
const FOOT = 0.42; // lowest boughs; bare trunk below
const BASE = 1.86; // radius of the lowest boughs
const ROWS = 17;
const STAR_Y = HEIGHT + 0.3;
const GROUND = [27, 22];
const CHARGE_SECONDS = 2.7;
const MAX_ORNAMENTS = 90;
const FIRST_ORNAMENTS = 34;
const ORNAMENT_COLORS = ["#d8283c", "#e7b94e", "#f5f1e6", "#1f9d68", "#d8283c", "#4f8dff", "#e7b94e", "#ee5c9a"];
const FIREWORK_COLORS = ["#ff4a5e", "#ffc561", "#54e39a", "#6fb4ff", "#ff7ac0", "#c79bff", "#fff1cf"];
const BULB_COLORS = ["#ffb84d", "#ff3b4e", "#ffd98f", "#ffb84d", "#2fe08a", "#ffd98f", "#5fb8ff"].map((color) => new Color(color));

const WHITE = new Color(1, 1, 1);
const BRASS = new Color("#e2a94a");

const TAU = Math.PI * 2;
const between = (min, max) => min + Math.random() * (max - min);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

/** Radius of the foliage at height v (0 = lowest boughs, 1 = tip). */
const boughRadius = (v) => BASE * (1 - v) ** 0.94 + 0.05;
const boughY = (v) => FOOT + v * (HEIGHT - FOOT);

/* ---------------------------------------------------------------- shaders */

const boughVertex = /* glsl */ `
attribute vec3 aGlow; // light the nearest bulbs would throw here
attribute vec3 aBough; // height, reach, phase
uniform float uTime;
varying vec2 vUv;
varying vec3 vGlow;
varying vec3 vBough;
varying vec3 vNormalW;
varying vec3 vWorld;
varying float vDepth;
void main() {
  vUv = uv;
  vGlow = aGlow;
  vBough = aBough;
  vec3 p = position;
  p.y += sin(uTime * 1.1 + aBough.z * 6.28) * 0.022 * aBough.y * aBough.y;
  p.x += sin(uTime * 0.7 + aBough.x * 3.0) * 0.012 * aBough.x;
  mat4 world = modelMatrix;
  #ifdef USE_INSTANCING
    world = modelMatrix * instanceMatrix;
  #endif
  vec4 worldPosition = world * vec4(p, 1.0);
  vWorld = worldPosition.xyz;
  vNormalW = normalize(mat3(world) * normal);
  vec4 view = viewMatrix * worldPosition;
  vDepth = -view.z;
  gl_Position = projectionMatrix * view;
}
`;
const boughFragment = /* glsl */ `
uniform sampler2D uMap; // r = needle shade, g = snow
uniform float uTime;
uniform float uPower;
uniform float uFlash;
uniform float uSpread;
uniform vec3 uSky; // colour of the last firework
uniform vec4 uTouch; // pointer in world space, strength
varying vec2 vUv;
varying vec3 vGlow;
varying vec3 vBough;
varying vec3 vNormalW;
varying vec3 vWorld;
varying float vDepth;
void main() {
  vec4 texel = texture2D(uMap, vUv);
  float alpha = (texel.a - 0.42) / max(fwidth(texel.a), 0.0001) + 0.5;
  if (alpha < 0.15) discard;
  vec3 data = texel.rgb / max(texel.a, 0.2);
  vec3 n = normalize(vNormalW);
  float up = clamp(n.y, 0.0, 1.0);
  float ao = mix(0.04, 1.0, pow(vBough.y, 2.6));
  // Every spray caught a different amount of snow.
  float caught = (0.25 + 0.75 * fract(vBough.z * 7.3)) * (0.4 + 0.6 * up) * smoothstep(0.35, 0.95, vBough.y);
  float snow = smoothstep(0.98 - caught * 0.75, 1.12 - caught * 0.75, data.g);
  vec3 pine = mix(vec3(0.004, 0.018, 0.017), vec3(0.028, 0.115, 0.055), data.r * data.r) * (0.7 + 0.6 * vBough.z);
  vec3 albedo = mix(pine, vec3(0.62, 0.73, 0.86), snow);

  float moon = max(0.0, dot(n, normalize(vec3(-0.62, 0.66, 0.42))));
  vec3 light = (vec3(0.10, 0.17, 0.32) * (0.35 + 0.65 * up) + vec3(0.42, 0.60, 1.0) * moon * 0.75) * ao;
  light += uSky * (0.35 + 0.65 * up) * ao;

  #ifdef FOREST
    // Lit by the tree in the clearing, and hazy with distance.
    vec3 toTree = vec3(0.0, 2.2, 0.6) - vWorld;
    float reach = max(0.0, dot(n, normalize(toTree))) * 0.8 + 0.2;
    light += vec3(1.0, 0.60, 0.26) * reach * uPower * (1.0 + uFlash * 2.0) * 9.0 / (6.0 + dot(toTree, toTree));
    light += vGlow * uSpread * 0.8;
    vec3 color = albedo * light;
    float haze = max(smoothstep(14.0, 24.0, vDepth), smoothstep(-2.5, -6.0, vWorld.x)); // quiet behind the copy
    color = mix(color, mix(vec3(0.006, 0.020, 0.036), vec3(0.018, 0.010, 0.016), uPower), haze * 0.9);
  #else
    float v = vBough.x;
    float front = uPower * 1.14 - 0.02;
    float lit = 1.0 - smoothstep(front - 0.10, front + 0.02, v);
    float charging = step(0.004, uPower) * step(uPower, 0.999);
    float edge = exp(-pow((v - front) / 0.05, 2.0)) * charging;
    float wave = exp(-pow((v - 1.15 + (1.0 - uFlash) * 1.9) / 0.11, 2.0)) * step(0.02, uFlash);
    float breathe = 0.86 + 0.14 * sin(uTime * 1.7 + vBough.z * 40.0);
    light += vGlow * lit * breathe * 1.1;
    // Light from deep inside the tree, so the gaps between boughs glow.
    light += vec3(1.0, 0.52, 0.18) * lit * (0.10 + 1.1 * (1.0 - vBough.y)) * (1.0 + uFlash * 1.6);
    light += vec3(1.0, 0.74, 0.36) * (edge * 2.4 + wave * 2.4);
    vec3 away = vWorld - uTouch.xyz;
    light += vec3(1.0, 0.72, 0.36) * exp(-dot(away, away) * 7.0) * uTouch.w * 1.5;
    vec3 color = albedo * light;
    color += vec3(1.0, 0.62, 0.22) * (edge * 0.10 + wave * 0.08);
  #endif
  color = 1.0 - exp(-color * 1.7);
  gl_FragColor = vec4(color, min(alpha, 1.0));
  #include <colorspace_fragment>
}
`;

const bulbVertex = /* glsl */ `
attribute vec3 aColor;
attribute vec2 aSeed; // when it lights (0..1), index
uniform float uTime;
uniform float uPower;
uniform float uFlash;
uniform float uSize;
uniform float uPixelRatio;
uniform vec4 uTouch;
varying vec3 vColor;
varying float vLit;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec4 view = viewMatrix * world;
  gl_Position = projectionMatrix * view;
  // Sit a little proud of the boughs so needles do not cut the glow in half.
  vec4 proud = projectionMatrix * vec4(view.xyz + vec3(0.0, 0.0, 0.42), 1.0);
  gl_Position.z = proud.z / proud.w * gl_Position.w;
  float front = uPower * 1.06 - 0.02;
  float on = 1.0 - smoothstep(front - 0.015, front, aSeed.x);
  float pop = on * exp(-max(0.0, front - aSeed.x) * 22.0) * step(uPower, 0.999);
  float chase = pow(0.5 + 0.5 * sin(uTime * 2.1 - aSeed.y * 0.55), 3.0);
  float twinkle = 0.5 + 0.5 * sin(uTime * (1.3 + fract(aSeed.y * 0.618) * 2.6) + aSeed.y * 4.1);
  vec3 away = world.xyz - uTouch.xyz;
  float touch = exp(-dot(away, away) * 6.0) * uTouch.w;
  vLit = on * (0.85 + 0.35 * chase + 0.25 * twinkle) + pop * 1.4 + on * uFlash * 0.8 + touch * 0.9;
  gl_PointSize = clamp(uSize * uPixelRatio * (0.55 + 0.5 * min(vLit, 2.0)) / max(1.0, -view.z), 2.0, 110.0);
  vColor = aColor;
}
`;
const bulbFragment = /* glsl */ `
varying vec3 vColor;
varying float vLit;
void main() {
  float radius = length(gl_PointCoord - 0.5) * 2.0;
  float core = 1.0 - smoothstep(0.10, 0.19, radius);
  float halo = exp(-radius * radius * 9.0) * 0.75 + exp(-radius * 5.0) * 0.25;
  halo *= 1.0 - smoothstep(0.7, 1.0, radius);
  float lit = min(1.0, vLit);
  vec3 color = mix(vColor, vec3(1.0, 0.97, 0.90), core * 0.7 * lit);
  // Unlit bulbs stay as small beads of dark coloured glass.
  float alpha = halo * 0.62 * vLit + core * mix(0.20, 1.0, lit);
  if (alpha < 0.006) discard;
  gl_FragColor = vec4(color, min(1.0, alpha));
  #include <colorspace_fragment>
}
`;

// Blown glass, with what it mirrors drawn directly: night sky, snowfield, a
// lit window and the lights around it. No environment map to prefilter.
const glassVertex = /* glsl */ `
varying vec3 vNormalW;
varying vec3 vWorld;
varying vec3 vTint;
void main() {
  mat4 world = modelMatrix * instanceMatrix;
  vec4 worldPosition = world * vec4(position, 1.0);
  vWorld = worldPosition.xyz;
  vNormalW = normalize(mat3(world) * normal);
  vTint = vec3(1.0);
  #ifdef USE_INSTANCING_COLOR
    vTint = instanceColor.rgb;
  #endif
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;
const glassFragment = /* glsl */ `
uniform float uPower;
uniform float uFlash;
uniform vec3 uSky;
varying vec3 vNormalW;
varying vec3 vWorld;
varying vec3 vTint;
void main() {
  vec3 n = normalize(vNormalW);
  vec3 v = normalize(cameraPosition - vWorld);
  vec3 r = reflect(-v, n);
  float facing = max(0.0, dot(n, v));
  float fresnel = pow(1.0 - facing, 4.0);

  // Dark sky over a snowfield, split by a glowing horizon: the hard contrast
  // is what makes it read as polished glass.
  vec3 mirror = mix(vec3(0.05, 0.08, 0.15), vec3(0.015, 0.025, 0.06), smoothstep(0.0, 0.8, r.y));
  mirror = mix(mirror, vec3(0.20, 0.25, 0.34) * (0.55 + 0.6 * uPower), smoothstep(-0.02, -0.16, r.y) * (1.0 - 0.75 * smoothstep(-0.2, -0.9, r.y)));
  mirror += vec3(1.0, 0.62, 0.28) * exp(-pow((r.y + 0.02) / 0.13, 2.0)) * 1.5 * uPower;
  // Bokeh of the other bulbs.
  float specks = sin(atan(r.x, r.z) * 7.0 + 1.0) * sin(r.y * 9.0 + 2.0);
  mirror += vec3(1.0, 0.76, 0.42) * smoothstep(0.80, 0.98, specks) * 1.8 * uPower;
  mirror += uSky * smoothstep(-0.2, 0.6, r.y);
  vec3 axis = normalize(vec3(-0.52, 0.56, 0.64));
  float depth = dot(r, axis);
  vec2 pane = vec2(dot(r, normalize(vec3(0.64, 0.0, 0.52))), dot(r, normalize(vec3(0.29, 0.83, -0.36)))) / max(depth, 0.01);
  vec2 inside = smoothstep(vec2(0.50), vec2(0.30), abs(pane));
  float window = inside.x * inside.y * step(0.0, depth);

  vec3 deep = vTint * vTint;
  float moon = max(0.0, dot(n, normalize(vec3(-0.5, 0.7, 0.6))));
  float hearth = 0.25 + 0.75 * max(0.0, dot(n, normalize(vec3(0.15, -0.1, 1.0))));
  vec3 color = deep * (vec3(0.03, 0.045, 0.08) + vec3(0.10, 0.13, 0.20) * moon + vec3(1.0, 0.72, 0.48) * uPower * hearth * 0.62);
  color += mirror * mix(vTint * 1.15, vec3(0.9), fresnel) * (0.42 + 0.58 * uPower);
  color += mix(vTint, vec3(0.9, 0.95, 1.0), 0.7) * window * mix(0.22, 1.7, uPower);
  color *= 1.0 + uFlash * 0.7;
  gl_FragColor = vec4(1.0 - exp(-color * 1.5), 1.0);
  #include <colorspace_fragment>
}
`;

const dustVertex = /* glsl */ `
attribute vec3 aSeed;
uniform float uTime;
uniform float uPower;
uniform float uFlash;
uniform float uPixelRatio;
varying float vAlpha;
void main() {
  // Two ribbons of light winding up around the tree.
  float h = fract(aSeed.x + uTime * 0.055);
  float angle = floor(aSeed.y * 2.0) * 3.14159 + h * 15.0 - uTime * 0.35 + (aSeed.z - 0.5) * 0.7;
  float radius = ${BASE.toFixed(2)} * pow(1.0 - h, 0.9) * 1.12 + 0.22 + 0.16 * fract(aSeed.y * 17.0);
  vec3 p = vec3(cos(angle) * radius, 0.25 + h * ${(STAR_Y - 0.1).toFixed(2)} + 0.12 * sin(aSeed.z * 40.0 + uTime), sin(angle) * radius);
  vec4 view = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * view;
  float twinkle = pow(0.5 + 0.5 * sin(uTime * (3.0 + aSeed.z * 5.0) + aSeed.y * 90.0), 2.0);
  float reached = 1.0 - smoothstep(uPower * 1.1 - 0.12, uPower * 1.1, h);
  vAlpha = reached * smoothstep(0.0, 0.06, h) * (1.0 - smoothstep(0.92, 1.0, h)) * (0.2 + 0.8 * twinkle) * (0.6 + uFlash);
  gl_PointSize = vAlpha < 0.01 ? 0.0 : clamp((34.0 + 74.0 * aSeed.z * aSeed.z) * uPixelRatio / -view.z, 1.0, 20.0);
}
`;
const dustFragment = /* glsl */ `
varying float vAlpha;
void main() {
  float radius = length(gl_PointCoord - 0.5) * 2.0;
  float alpha = (exp(-radius * radius * 7.0) * 0.6 + 1.0 - smoothstep(0.1, 0.3, radius)) * vAlpha;
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(1.0, 0.84, 0.52, min(1.0, alpha));
  #include <colorspace_fragment>
}
`;

const sparkVertex = /* glsl */ `
attribute vec3 aVelocity;
attribute vec3 aColor;
attribute vec4 aLife; // start, duration, size, gravity
uniform float uTime;
uniform float uPixelRatio;
varying vec3 vColor;
varying float vAlpha;
void main() {
  float age = uTime - aLife.x;
  if (age < 0.0 || age > aLife.y) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vAlpha = 0.0;
    return;
  }
  float life = age / aLife.y;
  float travel = (1.0 - exp(-age * 1.9)) / 1.9;
  vec3 p = position + aVelocity * travel - vec3(0.0, aLife.w * age * age, 0.0);
  vec4 view = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * view;
  float flicker = 0.6 + 0.4 * sin(uTime * 38.0 + aVelocity.x * 50.0 + aVelocity.y * 31.0);
  vAlpha = pow(1.0 - life, 1.25) * mix(1.0, flicker, smoothstep(0.35, 0.75, life)) * min(1.0, 0.35 + aLife.z * 0.65);
  gl_PointSize = clamp(240.0 * uPixelRatio * aLife.z * (0.45 + 0.55 * (1.0 - life)) / -view.z, 1.4, 60.0);
  vColor = mix(vec3(1.0, 0.97, 0.88), aColor, smoothstep(0.0, 0.16, life));
}
`;
const sparkFragment = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  float radius = length(gl_PointCoord - 0.5) * 2.0;
  float alpha = (exp(-radius * radius * 9.0) + (1.0 - smoothstep(0.05, 0.25, radius))) * vAlpha;
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(vColor, min(1.0, alpha));
  #include <colorspace_fragment>
}
`;

// Snow drifts never change, so their noise is drawn once into a texture.
const driftVertex = /* glsl */ `varying vec2 vUv;
  void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`;
const driftFragment = /* glsl */ `
varying vec2 vUv;
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y);
}
float drift(vec2 p) {
  return noise(p * 0.55) + 0.5 * noise(p * 1.3 + 4.0) + 0.16 * noise(p * 5.0);
}
void main() {
  vec2 p = (vUv - 0.5) * vec2(${GROUND[0].toFixed(1)}, ${(-GROUND[1]).toFixed(1)});
  // Moonlight raking across soft drifts.
  float slope = drift(p + vec2(-0.12, 0.05)) - drift(p);
  gl_FragColor = vec4(clamp(0.5 + slope * 3.2, 0.0, 1.0), noise(p * 1.15 + 9.0), 0.0, 1.0);
}
`;

const worldVertex = /* glsl */ `varying vec3 vWorld;
  varying vec2 vUv;
  void main(){vUv=uv;vec4 w=modelMatrix*vec4(position,1.);vWorld=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`;
const groundFragment = /* glsl */ `
uniform float uPower;
uniform float uFlash;
uniform float uTime;
uniform vec3 uSky;
uniform vec4 uGifts[${projects.length}]; // x, z, half width, open
uniform vec3 uGiftColors[${projects.length}];
uniform sampler2D uDrifts;
uniform float uFade; // pixels over which the bottom edge melts away
varying vec3 vWorld;
varying vec2 vUv;
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
void main() {
  vec2 p = vWorld.xz;
  float d = length(p * vec2(1.0, 1.1));
  vec2 drifts = texture2D(uDrifts, vUv).rg; // moonlit relief, bulb hue
  float relief = drifts.r;
  vec3 snow = mix(vec3(0.030, 0.062, 0.115), vec3(0.115, 0.190, 0.300), relief);

  float pool = exp(-d * d * 0.085);
  float warm = pool * uPower;
  snow += vec3(1.0, 0.56, 0.20) * warm * (0.42 + 0.40 * relief) * (1.0 + 0.04 * sin(uTime * 2.1));
  // Coloured spill from the bulbs.
  vec3 spill = mix(vec3(1.0, 0.12, 0.16), vec3(0.10, 0.85, 0.45), smoothstep(0.35, 0.65, drifts.g));
  snow += spill * warm * 0.13 * exp(-pow(d - 2.4, 2.0) * 0.8);
  snow += uSky * (0.12 + 0.20 * relief);
  // The ring that runs out across the snow when the star ignites.
  float ring = exp(-pow((d - (1.0 - uFlash) * 13.0) / 0.55, 2.0)) * smoothstep(0.02, 0.5, uFlash);
  snow += vec3(1.0, 0.72, 0.34) * ring * 0.9;

  float shade = 1.0 - 0.72 * exp(-d * d * 0.55);
  if (p.y > 0.0 && p.y < 5.0 && abs(p.x) < 5.0) for (int i = 0; i < ${projects.length}; i++) {
    vec2 away = p - uGifts[i].xy;
    float r = dot(away, away) / (uGifts[i].z * uGifts[i].z);
    shade *= 1.0 - 0.78 * exp(-r * r * 0.32);
    snow += uGiftColors[i] * uGifts[i].w * exp(-r * 0.35) * 0.55;
  }
  snow *= shade;
  // Crystals that catch the light as it flickers.
  vec2 cell = floor(p * 26.0);
  float seed = hash(cell);
  float glint = step(0.985, seed) * pow(0.5 + 0.5 * sin(uTime * 1.6 + seed * 900.0), 8.0);
  glint *= 1.0 - smoothstep(0.1, 0.5, length(fract(p * 26.0) - 0.5));
  snow += mix(vec3(0.45, 0.60, 0.85), vec3(1.0, 0.82, 0.50), uPower) * glint * (0.35 + warm * 1.4);

  float alpha = (1.0 - smoothstep(4.5, 11.5, length(p * vec2(0.86, 1.12)))) * 0.97;
  alpha *= smoothstep(0.0, uFade, gl_FragCoord.y);
  gl_FragColor = vec4(1.0 - exp(-snow * 1.5), alpha);
  #include <colorspace_fragment>
}
`;

/* --------------------------------------------------------------- textures */

/** One fir spray, seen from above: red = needle shade, green = snow. */
function* createSprayTexture() {
  const width = 512; // drawing units; a spray is ~230 px long, so half that is plenty
  const height = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = width / 2;
  canvas.height = height / 2;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.scale(0.5, 0.5);
  const random = lcg(77);
  context.lineCap = "round";
  const line = (x, y, angle, length, thick, r, g) => {
    context.strokeStyle = `rgb(${Math.round(r * 255)},${Math.round(g * 255)},0)`;
    context.lineWidth = thick;
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
    context.stroke();
  };
  const twig = (x, y, angle, length) => {
    line(x, y, angle, length, 7, 0.08, 0);
    for (let pass = 0; pass < 2; pass++) {
      for (let at = 0; at < length; at += 9) {
        const taper = Math.min(1, (length - at) / 60 + 0.35);
        for (const side of [-1, 1]) {
          const px = x + Math.cos(angle) * at;
          const py = y + Math.sin(angle) * at;
          line(px, py, angle + side * (0.62 + random() * 0.36), (34 + random() * 16) * taper, 6 - pass * 2, pass ? 0.45 + random() * 0.55 : 0.1 + random() * 0.3, 0);
        }
      }
    }
    // Snow rests along the twig in broken clumps.
    let depth = random();
    for (let at = length * 0.2; at < length; at += 6) {
      depth = Math.max(0.2, Math.min(1, depth + (random() - 0.5) * 0.5));
      const px = x + Math.cos(angle) * at + (random() - 0.5) * 9;
      const py = y + Math.sin(angle) * at + (random() - 0.5) * 9;
      line(px, py, angle + (random() - 0.5) * 2, 3 + random() * 7, 6 + depth * 20, 0.9, 0.35 + depth * 0.65);
    }
  };
  const up = -Math.PI / 2;
  const twigs = 15;
  for (let i = 0; i < twigs; i++) {
    const t = i / twigs;
    const y = height - 20 - t * (height - 150);
    const length = (225 * Math.sin(Math.min(1, t * 1.5 + 0.35) * 1.5708) * (1 - t) ** 0.55 + 34) * (0.86 + random() * 0.22);
    for (const side of [-1, 1]) twig(width / 2, y - (side > 0 ? 24 : 0), up + side * (0.95 - t * 0.28 + (random() - 0.5) * 0.16), length);
    yield;
  }
  twig(width / 2, height - 10, up, height - 60);
  const texture = new CanvasTexture(canvas);
  texture.anisotropy = 4;
  return texture;
}

/** Wrapping paper: a tone-on-tone print, one design per gift. */
function createPaper(color, design) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 288; // the last 32 rows are plain white, for the ribbon
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const base = new Color(color);
  const css = (scale, lift = 0) => `#${base.clone().multiplyScalar(scale).lerp(new Color("#fff4dc"), lift).getHexString()}`;
  context.fillStyle = css(0.42);
  context.fillRect(0, 0, 256, 256);
  context.strokeStyle = context.fillStyle = css(0.85, 0.3);
  const each = (step, draw) => {
    for (let y = 0; y <= 256 / step; y++) {
      for (let x = -1; x <= 256 / step; x++) {
        context.save();
        context.translate((x + (y % 2) / 2 + 0.25) * step, (y + 0.25) * step);
        draw(x + y);
        context.restore();
      }
    }
  };
  const star = (points, outer, inner) => {
    context.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const angle = (i * Math.PI) / points - Math.PI / 2;
      const radius = i % 2 ? inner : outer;
      context.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
    }
    context.fill();
  };
  const flake = (radius) => {
    context.lineWidth = 2.4;
    for (let arm = 0; arm < 6; arm++) {
      context.rotate(Math.PI / 3);
      context.beginPath();
      context.moveTo(0, 0);
      context.lineTo(0, radius);
      context.moveTo(-radius * 0.28, radius * 0.86);
      context.lineTo(0, radius * 0.56);
      context.lineTo(radius * 0.28, radius * 0.86);
      context.stroke();
    }
  };
  const stripes = (angle, step, width, alpha) => {
    context.save();
    context.globalAlpha = alpha;
    context.translate(128, 128);
    context.rotate(angle);
    for (let x = -192; x <= 192; x += step) context.fillRect(x, -192, width, 384);
    context.restore();
  };
  const designs = [
    () => each(64, () => flake(20)),
    () => stripes(0.785, 32, 11, 0.85),
    () => each(43, (i) => star(4, i % 2 ? 11 : 6, i % 2 ? 3 : 2)),
    () => each(32, () => context.fillRect(-4, -4, 8, 8)),
    () => {
      stripes(0, 43, 15, 0.45);
      stripes(1.571, 43, 15, 0.45);
      stripes(0, 43, 3, 0.9);
      stripes(1.571, 43, 3, 0.9);
    },
    () =>
      each(36, () => {
        context.beginPath();
        context.arc(0, 0, 6, 0, TAU);
        context.fill();
      }),
    () => each(52, () => star(5, 14, 6)),
  ];
  designs[design % designs.length]();
  context.fillStyle = "#fff";
  context.fillRect(0, 256, 256, 32);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/* ------------------------------------------------------------------- tree */

/**
 * Whorls of drooping sprays merged into one mesh, with the glow of the bulbs
 * baked per vertex. `tips` are the places an ornament can hang from.
 */
function* createFoliage(bulbs, { density, base, steps }) {
  const random = lcg(2412);
  const position = [];
  const normal = [];
  const uv = [];
  const bough = [];
  const index = [];
  const tips = [];
  const n = new Vector3();

  const spray = (v, angle, radius, rise, droop) => {
    const phase = random();
    const width = 0.3 + radius * 0.44;
    const lean = (random() - 0.5) * 0.3;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const start = position.length / 3;
    const tipY = boughY(v);
    const mirror = random() < 0.5;
    for (let i = 0; i <= steps; i++) {
      const s = i / steps;
      const r = 0.03 + radius * s;
      // Leaves the trunk level, droops, then lifts slightly at the tip.
      const y = tipY + rise - (rise + droop) * s ** 1.25 + droop * s ** 4;
      const slope = (rise + droop) * 1.25 * s ** 0.25 - droop * 4 * s ** 3;
      for (let j = -1; j <= 1; j++) {
        const side = (j * width) / 2;
        position.push(cos * r - sin * side, y - Math.abs(j) * width * 0.17 + j * lean * width * 0.5, sin * r + cos * side);
        // Half surface, half outward: reads as a soft volume, not as cards.
        const nx = slope * 0.55 + 0.45;
        n.set(cos * nx - sin * j * 0.5, radius * 0.75 + 0.12, sin * nx + cos * j * 0.5).normalize();
        normal.push(n.x, n.y, n.z);
        uv.push(mirror ? 0.5 - j * 0.5 : 0.5 + j * 0.5, s);
        bough.push(v, Math.min(1, (r / boughRadius(v)) * 1.02), phase);
      }
    }
    for (let i = 0; i < steps; i++) {
      for (let j = 0; j < 2; j++) {
        const a = start + i * 3 + j;
        index.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
      }
    }
    return new Vector3(cos * (radius + 0.03), tipY, sin * (radius + 0.03));
  };

  for (let row = 0; row < ROWS; row++) {
    const v = (row / ROWS) ** 0.96;
    const radius = boughRadius(v);
    const count = Math.round(base + radius * density);
    for (let i = 0; i < count; i++) {
      const angle = ((i + row * 0.5 + (random() - 0.5) * 0.45) / count) * TAU;
      const length = radius * (0.9 + random() * 0.18);
      const tip = spray(v + (random() - 0.5) * 0.02, angle, length, 0.12 + radius * 0.42, 0.05 + radius * 0.13);
      if (row < ROWS - 2) tips.push(tip);
      // A shorter spray above it fills the gap up to the next whorl.
      spray(Math.min(0.97, v + 0.03), angle + (random() + 0.2) * (Math.PI / count), radius * (0.62 + random() * 0.16), 0.1 + radius * 0.34, 0.04 + radius * 0.1);
    }
    yield;
  }
  // The leader: a few upright shoots under the star.
  for (let i = 0; i < 6; i++) spray(0.955 + i * 0.006, i * 1.05, 0.13 + (i % 2) * 0.05, 0.3, 0.02);

  const glow = new Float32Array(position.length);
  for (let i = 0; i < position.length; i += 3) {
    if (i % 1500 === 0) yield;
    for (const bulb of bulbs) {
      const dy = position[i + 1] - bulb.y;
      if (dy > 0.8) continue;
      if (dy < -0.95) break; // bulbs are listed from the ground up
      const dx = position[i] - bulb.x;
      const dz = position[i + 2] - bulb.z;
      const power = 0.034 / (0.03 + dx * dx + dy * dy + dz * dz);
      if (power < 0.05) continue;
      glow[i] += bulb.color.r * power;
      glow[i + 1] += bulb.color.g * power;
      glow[i + 2] += bulb.color.b * power;
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normal, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  geometry.setAttribute("aBough", new Float32BufferAttribute(bough, 3));
  geometry.setAttribute("aGlow", new BufferAttribute(glow, 3));
  geometry.setIndex(index);
  return { geometry, tips };
}

/** Bulb positions on a helix down the tree. */
function layBulbs(count, turns) {
  return Array.from({ length: count }, (_, i) => {
    const v = 0.965 * (1 - Math.sqrt(1 - (i + 0.5) / count)) ** 0.92; // even spacing on a cone
    const angle = v * TAU * turns;
    const radius = boughRadius(v) * 1.03 + 0.03;
    // The cable sags between boughs.
    const y = boughY(v) + 0.1 * (1 - v) + 0.045 * Math.sin(i * 0.9);
    return { x: Math.cos(angle) * radius, y, z: Math.sin(angle) * radius, order: v, color: BULB_COLORS[i % BULB_COLORS.length] };
  });
}

const trackPixelRatio = (points, uniforms) => {
  points.raycast = () => {};
  points.frustumCulled = false;
  points.onBeforeRender = (renderer) => {
    uniforms.uPixelRatio.value = renderer.getPixelRatio();
  };
  return points;
};

function createBulbPoints(bulbs, size, touch) {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(bulbs.flatMap((bulb) => [bulb.x, bulb.y, bulb.z]), 3));
  geometry.setAttribute("aColor", new Float32BufferAttribute(bulbs.flatMap((bulb) => bulb.color.toArray()), 3));
  geometry.setAttribute("aSeed", new Float32BufferAttribute(bulbs.flatMap((bulb, i) => [bulb.order, i]), 2));
  const uniforms = { uTime: { value: 0 }, uPower: { value: 0 }, uFlash: { value: 0 }, uSize: { value: size }, uPixelRatio: { value: 1 }, uTouch: touch };
  const material = new ShaderMaterial({ uniforms, vertexShader: bulbVertex, fragmentShader: bulbFragment, transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false });
  return { points: trackPixelRatio(new Points(geometry, material), uniforms), uniforms };
}

function* createTree(compact) {
  const random = lcg(2412);
  const root = new Group();
  const forest = new Group();
  const disposables = [];
  const keep = (resource) => {
    disposables.push(resource);
    return resource;
  };

  const bulbList = layBulbs(compact ? 190 : 320, compact ? 8 : 10);
  const foliage = yield* createFoliage(bulbList, compact ? { base: 4, density: 6.5, steps: 4 } : { base: 5, density: 8, steps: 5 });
  const distantFoliage = yield* createFoliage(bulbList, { base: 4, density: 6, steps: 3 });
  keep(foliage.geometry);
  keep(distantFoliage.geometry);
  const map = keep(yield* createSprayTexture());
  const touch = { value: new Vector4(0, -9, 0, 0) };
  const shared = {
    uMap: { value: map },
    uTime: { value: 0 },
    uPower: { value: 0 },
    uFlash: { value: 0 },
    uSpread: { value: 0 },
    uSky: { value: new Color(0, 0, 0) },
    uTouch: touch,
  };
  const needles = (defines) =>
    keep(new ShaderMaterial({ uniforms: shared, defines, vertexShader: boughVertex, fragmentShader: boughFragment, side: DoubleSide, alphaToCoverage: true, toneMapped: false }));

  const boughs = new Mesh(foliage.geometry, needles({}));
  boughs.raycast = () => {};
  root.add(boughs);
  // A dark core so no sky shows through the middle of the tree.
  const bark = keep(new MeshBasicMaterial({ color: "#0b0806" }));
  const trunk = new Mesh(keep(new CylinderGeometry(0.03, 0.17, HEIGHT - 0.3, 12)), bark);
  trunk.position.y = (HEIGHT - 0.3) / 2;
  trunk.raycast = () => {};
  root.add(trunk);

  const bulbs = createBulbPoints(bulbList, compact ? 240 : 380, touch);
  keep(bulbs.points.geometry);
  keep(bulbs.points.material);
  root.add(bulbs.points);

  const star = createStar(0.34);
  star.material.metalness = 0.2; // there is no environment to mirror here
  star.root.position.y = STAR_Y;
  star.root.traverse((child) => {
    if (child instanceof Mesh) {
      keep(child.geometry);
      keep(child.material);
    }
  });
  root.add(star.root);

  /* The forest around the clearing: the same tree, smaller and out of reach. */
  const dummy = new Object3D();
  const places = [
    [3.9, -3.4, 0.8],
    [-3.5, -4.6, 0.72],
    [6.2, -6.2, 0.98],
    [2.1, -7.6, 0.82],
    [-1.8, -9.2, 0.9],
    [8.4, -4.6, 0.8],
  ].slice(0, compact ? 5 : 6);
  const firs = new InstancedMesh(distantFoliage.geometry, needles({ FOREST: 1 }), places.length);
  const distant = [];
  places.forEach(([x, z, scale], i) => {
    dummy.position.set(x, -0.1, z);
    dummy.rotation.y = i * 1.7;
    dummy.scale.set(scale * 0.94, scale, scale * 0.94);
    dummy.updateMatrix();
    firs.setMatrixAt(i, dummy.matrix);
    // Nearest trees light first.
    const delay = 0.08 + 0.7 * MathUtils.clamp((Math.hypot(x, z) - 4.5) / 6, 0, 1);
    bulbList.forEach((bulb, j) => {
      if (j % (compact ? 5 : 4)) return;
      const point = new Vector3(bulb.x, bulb.y, bulb.z).applyMatrix4(dummy.matrix);
      distant.push({ x: point.x, y: point.y, z: point.z, order: delay + bulb.order * 0.2, color: BULB_COLORS[j % 3 ? 0 : (i * 3 + 1) % BULB_COLORS.length] });
    });
  });
  firs.raycast = () => {};
  firs.frustumCulled = false;
  forest.add(firs);
  const distantBulbs = createBulbPoints(distant, compact ? 210 : 230, { value: new Vector4(0, -99, 0, 0) });
  keep(distantBulbs.points.geometry);
  keep(distantBulbs.points.material);
  forest.add(distantBulbs.points);

  /* Ribbons of light that wind up the tree. */
  const dustSeeds = new Float32Array((compact ? 190 : 420) * 3).map(() => random());
  const dustGeometry = keep(new BufferGeometry());
  dustGeometry.setAttribute("position", new BufferAttribute(new Float32Array(dustSeeds.length), 3));
  dustGeometry.setAttribute("aSeed", new BufferAttribute(dustSeeds, 3));
  const dustUniforms = { uTime: shared.uTime, uPower: shared.uPower, uFlash: shared.uFlash, uPixelRatio: { value: 1 } };
  const dust = trackPixelRatio(
    new Points(dustGeometry, keep(new ShaderMaterial({ uniforms: dustUniforms, vertexShader: dustVertex, fragmentShader: dustFragment, transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false }))),
    dustUniforms,
  );
  forest.add(dust);

  yield;

  /* Ornaments: one instanced ball and one brass cap each. */
  const glass = keep(new ShaderMaterial({ uniforms: shared, vertexShader: glassVertex, fragmentShader: glassFragment, toneMapped: false }));
  const balls = new InstancedMesh(keep(new SphereGeometry(1, compact ? 16 : 20, compact ? 10 : 14)), glass, MAX_ORNAMENTS);
  const caps = new InstancedMesh(keep(new CylinderGeometry(0.2, 0.24, 0.26, 8)), glass, MAX_ORNAMENTS);
  for (const mesh of [balls, caps]) {
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.raycast = () => {};
    root.add(mesh);
  }
  const hung = [];
  let settled = false; // instance matrices only change while an ornament swings
  let nextSlot = FIRST_ORNAMENTS;
  /** Hangs from the free bough tip nearest to a point in tree space. */
  const hang = (target, size, born = -99) => {
    let best = null;
    let nearest = Infinity;
    for (const tip of foliage.tips) {
      if (tip.ornament) continue;
      const distance = tip.distanceToSquared(target);
      if (distance < nearest) {
        nearest = distance;
        best = tip;
      }
    }
    if (!best) return null;
    let slot = hung.length;
    if (slot >= MAX_ORNAMENTS) {
      // Full: the oldest one a visitor hung makes room.
      slot = nextSlot;
      nextSlot = nextSlot + 1 < MAX_ORNAMENTS ? nextSlot + 1 : FIRST_ORNAMENTS;
      hung[slot].tip.ornament = false;
    }
    best.ornament = true;
    const out = 1 - 0.05 / Math.max(0.3, Math.hypot(best.x, best.z));
    hung[slot] = { tip: best, x: best.x * out, y: best.y - size * 0.75, z: best.z * out, size, born };
    balls.setColorAt(slot, new Color(ORNAMENT_COLORS[(slot * 5 + Math.floor(slot / 8)) % ORNAMENT_COLORS.length]));
    caps.setColorAt(slot, BRASS);
    balls.instanceColor.needsUpdate = caps.instanceColor.needsUpdate = true;
    settled = false;
    return hung[slot];
  };
  const spot = new Vector3();
  for (let i = 0; i < FIRST_ORNAMENTS; i++) {
    const v = 0.03 + 0.86 * (1 - Math.sqrt((i + 0.6) / FIRST_ORNAMENTS)) ** 0.9;
    const angle = i * 2.399963;
    hang(spot.set(Math.cos(angle) * boughRadius(v), boughY(v), Math.sin(angle) * boughRadius(v)), 0.09 - 0.02 * v + random() * 0.045);
  }

  // Never drawn, only tapped.
  const hitCone = new Mesh(keep(new CylinderGeometry(0.12, BASE * 1.06, HEIGHT - FOOT + 0.25, 20)), keep(new MeshBasicMaterial()));
  hitCone.position.y = (HEIGHT + FOOT) / 2;
  hitCone.visible = false;
  root.add(hitCone);

  return {
    root,
    forest,
    textures: [map],
    hang,
    star: star.root,
    touch: touch.value,
    sky: shared.uSky.value,
    update({ time, motion, power, flash, spread }) {
      shared.uTime.value = motion;
      shared.uPower.value = power;
      shared.uFlash.value = flash;
      shared.uSpread.value = spread;
      bulbs.uniforms.uTime.value = distantBulbs.uniforms.uTime.value = motion;
      bulbs.uniforms.uPower.value = power;
      bulbs.uniforms.uFlash.value = flash;
      distantBulbs.uniforms.uPower.value = spread;
      const crown = MathUtils.smoothstep(power, 0.92, 1);
      star.uniforms.uTime.value = motion;
      star.uniforms.uStrength.value = crown * 0.95;
      star.uniforms.uEnergy.value = flash * 1.5;
      star.material.emissiveIntensity = 0.05 + 0.95 * crown + flash;
      star.body.rotation.y = 0.55 * Math.sin(motion * 0.6);
      star.root.scale.setScalar(1 + 0.45 * flash);
      if (settled) return;
      settled = hung.every((item) => time - item.born > 3);
      hung.forEach((item, i) => {
        const age = time - item.born;
        const pop = age < 0.9 ? 1 + Math.exp(-age * 6) * Math.cos(age * 22) * 0.6 - Math.exp(-age * 16) * 1.6 : 1;
        const size = Math.max(0.001, item.size * pop);
        const swing = age < 3 ? Math.exp(-age * 1.6) * Math.sin(age * 9) * 0.05 : 0;
        dummy.rotation.set(0, 0, 0);
        dummy.position.set(item.x + swing, item.y, item.z);
        dummy.scale.setScalar(size);
        dummy.updateMatrix();
        balls.setMatrixAt(i, dummy.matrix);
        dummy.position.y += size * 1.04;
        dummy.updateMatrix();
        caps.setMatrixAt(i, dummy.matrix);
      });
      balls.count = caps.count = hung.length;
      balls.instanceMatrix.needsUpdate = caps.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      disposables.forEach((resource) => resource.dispose());
      [balls, caps, firs].forEach((mesh) => mesh.dispose());
    },
  };
}

/* -------------------------------------------------------------- fireworks */

// Each shape fills `out` with a direction; length is the relative speed.
const starOutline = Array.from({ length: 5 }, (_, i) => {
  const corner = (k) => {
    const angle = Math.PI / 2 + (k * Math.PI) / 5;
    const reach = k % 2 ? 0.42 : 1;
    return [Math.cos(angle) * reach, Math.sin(angle) * reach];
  };
  return [corner(i * 2), corner(i * 2 + 1), corner(i * 2 + 2)];
});
const SHAPES = {
  peony(out) {
    out.randomDirection().multiplyScalar(between(0.74, 1));
  },
  ring(out, i) {
    if (i % 4 === 0) out.randomDirection().multiplyScalar(0.3);
    else out.set(Math.cos(i * 0.31), Math.sin(i * 0.31) * 0.42, Math.sin(i * 0.31) * 0.9);
  },
  snowflake(out, i) {
    const arm = ((i % 6) * Math.PI) / 3 + Math.PI / 6;
    const kind = Math.floor(i / 6) % 5;
    const t = Math.random();
    let along = t;
    let across = 0;
    if (kind > 1) {
      // Barbs at two places along each arm.
      const at = kind === 2 ? 0.42 : 0.68;
      along = at + t * 0.24;
      across = (Math.random() < 0.5 ? -1 : 1) * t * 0.26;
    }
    out.set(Math.cos(arm) * along - Math.sin(arm) * across, Math.sin(arm) * along + Math.cos(arm) * across, 0);
  },
  star(out, i) {
    const [a, b, c] = starOutline[i % 5];
    const t = Math.random() * 2;
    const [from, to, mix] = t < 1 ? [a, b, t] : [b, c, t - 1];
    out.set(MathUtils.lerp(from[0], to[0], mix), MathUtils.lerp(from[1], to[1], mix), 0);
  },
};

function createSparks(compact) {
  const pool = compact ? 5000 : 10000;
  const geometry = new BufferGeometry();
  const attributes = { position: 3, aVelocity: 3, aColor: 3, aLife: 4 };
  for (const [name, size] of Object.entries(attributes)) {
    geometry.setAttribute(name, new BufferAttribute(new Float32Array(pool * size), size).setUsage(DynamicDrawUsage));
  }
  geometry.attributes.aLife.array.fill(-100);
  const uniforms = { uTime: { value: 0 }, uPixelRatio: { value: 1 } };
  const material = new ShaderMaterial({ uniforms, vertexShader: sparkVertex, fragmentShader: sparkFragment, transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false });
  const points = trackPixelRatio(new Points(geometry, material), uniforms);
  let cursor = 0;
  let written = 0;
  let aliveUntil = -1;
  const color = new Color();
  const direction = new Vector3();
  const { position, aVelocity, aColor, aLife } = geometry.attributes;

  const add = (x, y, z, vx, vy, vz, tint, start, duration, size, gravity) => {
    position.setXYZ(cursor, x, y, z);
    aVelocity.setXYZ(cursor, vx, vy, vz);
    tint.toArray(aColor.array, cursor * 3);
    aLife.setXYZW(cursor, start, duration, size, gravity);
    cursor = (cursor + 1) % pool;
    written++;
    aliveUntil = Math.max(aliveUntil, start + duration);
  };
  return {
    points,
    /** One loose spark. */
    spark(origin, velocity, tint, { time, life = 0.9, size = 0.5, gravity = 0.4 }) {
      add(origin.x, origin.y, origin.z, velocity.x, velocity.y, velocity.z, color.set(tint), time, life, size, gravity);
    },
    /** A burst. `trail` copies of each spark follow it a moment behind. */
    explode(origin, { shape = "peony", count = 110, speed = 2.6, tint = "#ffc561", second = "#ffffff", time, life = 1.9, trail = 4, size = 1, gravity = 0.42, squash = 1 }) {
      const main = new Color(tint);
      const accent = new Color(second);
      const sparks = compact ? Math.round(count * 0.65) : count;
      for (let i = 0; i < sparks; i++) {
        SHAPES[shape](direction, i);
        direction.multiplyScalar(speed);
        direction.y *= squash;
        color.copy(Math.random() < 0.2 ? accent : main);
        const duration = life * between(0.75, 1.15);
        for (let k = 0; k < trail; k++) {
          add(origin.x, origin.y, origin.z, direction.x, direction.y, direction.z, color, time + k * 0.034, duration * (1 - k * 0.07), size * 0.82 ** k * (k ? 0.62 : 1), gravity);
        }
      }
    },
    /** Uploads only what was written since the last frame. */
    flush(time) {
      uniforms.uTime.value = time;
      points.visible = time < aliveUntil;
      if (!written) return;
      const from = (cursor - written + pool * 2) % pool;
      for (const attribute of [position, aVelocity, aColor, aLife]) {
        if (written < pool && from + written <= pool) attribute.addUpdateRange(from * attribute.itemSize, written * attribute.itemSize);
        else attribute.clearUpdateRanges();
        attribute.needsUpdate = true;
      }
      written = 0;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

/* ------------------------------------------------------------------ gifts */

/** A satin bow: loops of ribbon around a knot, plus two tails. */
function createBow() {
  const position = [];
  const index = [];
  const strip = (steps, at) => {
    const start = position.length / 3;
    for (let i = 0; i <= steps; i++) {
      const { x, y, z, sx, sz, width } = at(i / steps);
      position.push(x - sx * width, y, z - sz * width, x + sx * width, y, z + sz * width);
      if (i < steps) {
        const a = start + i * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  };
  const loops = [0.1, 1.35, 2.6, 3.85, 5.1];
  loops.forEach((angle, i) => {
    const reach = i % 2 ? 0.17 : 0.2;
    strip(18, (t) => {
      const turn = t * TAU;
      const out = (reach * (1 - Math.cos(turn))) / 2;
      const y = 0.055 + 0.1 * Math.sin(turn / 2) + 0.062 * Math.sin(turn);
      return { x: Math.cos(angle) * out, y, z: Math.sin(angle) * out, sx: -Math.sin(angle), sz: Math.cos(angle), width: 0.016 + 0.034 * Math.sin(t * Math.PI) };
    });
  });
  for (const angle of [0.75, 2.1]) {
    strip(8, (t) => ({
      x: Math.cos(angle) * t * 0.3,
      y: 0.03 + 0.035 * Math.sin(t * 9),
      z: Math.sin(angle) * t * 0.3,
      sx: -Math.sin(angle),
      sz: Math.cos(angle),
      width: 0.03,
    }));
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Bakes boxes, bands and bows into one mesh so a gift costs three draws. */
function mergeParts(parts) {
  const out = { position: [], normal: [], uv: [], color: [] };
  const point = new Vector3();
  const matrix = new Matrix4();
  for (const { geometry, at, scale, color, twoSided } of parts) {
    const { position, normal, uv } = geometry.attributes;
    const order = geometry.index ? Array.from(geometry.index.array) : Array.from({ length: position.count }, (_, i) => i);
    matrix.makeScale(...scale).setPosition(...at);
    for (const side of twoSided ? [1, -1] : [1]) {
      for (let k = 0; k < order.length; k++) {
        const i = side > 0 ? order[k] : order[order.length - 1 - k];
        out.position.push(...point.fromBufferAttribute(position, i).applyMatrix4(matrix));
        point.fromBufferAttribute(normal, i);
        out.normal.push(...point.set(point.x / scale[0], point.y / scale[1], point.z / scale[2]).normalize().multiplyScalar(side));
        // Ribbon samples the white strip of the paper texture and is tinted.
        if (color) out.uv.push(0.5, 0.045);
        else out.uv.push(uv.getX(i), 0.115 + uv.getY(i) * 0.885);
        out.color.push(...(color ?? WHITE));
      }
    }
  }
  const merged = new BufferGeometry();
  for (const [name, array] of Object.entries(out)) merged.setAttribute(name, new Float32BufferAttribute(array, name === "uv" ? 2 : 3));
  return merged;
}

/** Seven wrapped boxes, each in its venture's colour with its logo on the front. */
function* createGifts() {
  const disposables = [];
  const keep = (resource) => {
    disposables.push(resource);
    return resource;
  };
  // Templates; only the merged copies ever reach the GPU.
  const box = new RoundedBoxGeometry(1, 1, 1, 1, 0.035);
  const band = new BoxGeometry(1, 1, 1);
  const bow = createBow();
  const knot = new SphereGeometry(0.045, 8, 6);
  const face = keep(new PlaneGeometry(1, 1));
  const ribbons = ["#f6e3b4", "#c4182c", "#e8b04a"].map((color) => new Color(color));
  const ribbonOf = [2, 1, 0, 1, 1, 0, 1];

  // Light that pours out when a lid lifts.
  const beamCanvas = document.createElement("canvas");
  beamCanvas.width = 64;
  beamCanvas.height = 128;
  const beamContext = beamCanvas.getContext("2d");
  const image = beamContext.createImageData(64, 128);
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 64; x++) {
      const h = 1 - y / 127;
      const across = Math.abs(x / 63 - 0.5) * 2;
      const amount = (1 - h) ** 1.6 * MathUtils.clamp((0.62 + 0.38 * h - across) * 3.2, 0, 1);
      image.data.set([255, 255, 255, amount * 255], (y * 64 + x) * 4);
    }
  }
  beamContext.putImageData(image, 0, 0);
  const beamMap = keep(new CanvasTexture(beamCanvas));

  const gifts = [];
  for (const [index, project] of projects.entries()) {
    yield;
    const group = new Group();
    const width = [0.66, 0.6, 0.68, 0.62, 0.68, 0.6, 0.66][index % 7];
    const height = [0.5, 0.66, 0.46, 0.6, 0.46, 0.66, 0.5][index % 7];
    const map = keep(createPaper(project.light, index));
    const paper = keep(new MeshPhongMaterial({ map, vertexColors: true, specular: "#4a4238", shininess: 34, emissive: project.light, emissiveIntensity: 0 }));
    const ribbon = ribbons[ribbonOf[index % 7]];
    const add = (parent, geometry, material, position, scale) => {
      const mesh = new Mesh(geometry, material);
      mesh.position.set(...position);
      mesh.scale.set(...scale);
      parent.add(mesh);
      return mesh;
    };
    const seam = width * 0.27; // the ribbon runs beside the logo
    const boxed = (y, w, h, d) => [
      { geometry: box, at: [0, y, 0], scale: [w, h, w] },
      { geometry: band, at: [seam, y, 0], scale: [width * 0.14, h * d, w * 1.012], color: ribbon },
      { geometry: band, at: [0, y, -seam * 0.2], scale: [w * 1.012, h * d, width * 0.14], color: ribbon },
    ];
    add(group, keep(mergeParts(boxed(height / 2, width, height, 0.996))), paper, [0, 0, 0], [1, 1, 1]);
    const lid = new Group();
    lid.position.y = height;
    const trimmings = [
      { geometry: bow, at: [seam, 0.1, -seam * 0.2], scale: [1.05, 1.05, 1.05], color: ribbon, twoSided: true },
      { geometry: knot, at: [seam, 0.15, -seam * 0.2], scale: [1, 0.9, 1], color: ribbon },
    ];
    add(lid, keep(mergeParts([...boxed(0.045, width * 1.08, 0.13, 1.054), ...trimmings])), paper, [0, 0, 0], [1, 1, 1]);
    group.add(lid);

    const glow = keep(new MeshBasicMaterial({ color: new Color(project.light).lerp(new Color("#fff0c8"), 0.45), transparent: true, opacity: 0, depthWrite: false, blending: AdditiveBlending, toneMapped: false }));
    const inside = add(group, face, glow, [0, height + 0.012, 0], [width * 0.94, width * 0.94, 1]);
    inside.rotation.x = -Math.PI / 2;
    const beam = keep(glow.clone());
    beam.map = beamMap;
    beam.side = DoubleSide;
    const shaft = add(group, face, beam, [0, height + 0.62, 0], [width * 1.5, 1.25, 1]);
    inside.raycast = shaft.raycast = () => {};

    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const texture = keep(new CanvasTexture(canvas));
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 4;
    const tag = keep(new MeshBasicMaterial({ map: texture, transparent: true, toneMapped: false }));
    const label = add(group, face, tag, [-width * 0.13, height * 0.47, width / 2 + 0.009], [0.36, 0.36, 1]);
    label.raycast = () => {};
    const source = project.mark ?? project.logo;
    if (source) {
      const logo = new Image();
      logo.onload = () => {
        const scale = Math.min(186 / logo.naturalWidth, 186 / logo.naturalHeight);
        const w = logo.naturalWidth * scale;
        const h = logo.naturalHeight * scale;
        context.fillStyle = "#0a111b";
        context.strokeStyle = "#e9c987";
        context.lineWidth = 6;
        context.beginPath();
        context.roundRect(6, 6, 244, 244, 40);
        context.fill();
        context.stroke();
        context.drawImage(logo, (256 - w) / 2, (256 - h) / 2, w, h);
        texture.needsUpdate = true;
      };
      logo.src = source;
    }
    gifts.push({ group, lid, paper, glow, beam, tag, textures: [map, texture], hover: 0, opened: -9, width, height });
  }
  return {
    gifts,
    textures: [beamMap, ...gifts.flatMap((gift) => gift.textures)],
    /** A shallow arc in front of the trunk with every gift in clear view. */
    arrange(span, scale) {
      gifts.forEach((gift, index) => {
        const t = (index / (gifts.length - 1)) * 2 - 1;
        gift.scale = scale;
        gift.group.position.set(t * span, 0, 2.45 - 0.75 * t * t + (index % 2 ? 0.28 : 0));
        gift.group.rotation.y = -t * 0.18 + (index % 2 ? -0.2 : 0.16);
      });
    },
    dispose: () => disposables.forEach((resource) => resource.dispose()),
  };
}

/* ------------------------------------------------------------------ scene */

const idle = () =>
  new Promise((resolve) => {
    if (window.requestIdleCallback) requestIdleCallback(resolve, { timeout: 90 });
    else setTimeout(resolve, 16);
  });

/** Runs a generator a few milliseconds at a time so scrolling never waits. */
async function inSlices(work, isCancelled) {
  let started = performance.now();
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
    if (performance.now() - started < 5) continue;
    await idle();
    if (isCancelled()) return null;
    started = performance.now();
  }
}

function createGround(sky) {
  const target = new WebGLRenderTarget(1024, 832, { depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter });
  target.texture.anisotropy = 4;
  const drifts = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({ vertexShader: driftVertex, fragmentShader: driftFragment, depthTest: false, depthWrite: false, toneMapped: false }));
  drifts.frustumCulled = false;
  const uniforms = {
    uPower: { value: 0 },
    uFlash: { value: 0 },
    uTime: { value: 0 },
    uSky: { value: sky },
    uFade: { value: 1 },
    uDrifts: { value: target.texture },
    uGifts: { value: projects.map(() => new Vector4()) },
    uGiftColors: { value: projects.map((project) => new Color(project.light)) },
  };
  const mesh = new Mesh(
    new PlaneGeometry(...GROUND),
    new ShaderMaterial({ uniforms, vertexShader: worldVertex, fragmentShader: groundFragment, transparent: true, depthWrite: false, toneMapped: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = -5;
  mesh.raycast = () => {};
  return {
    mesh,
    uniforms,
    drifts,
    bake(gl) {
      gl.setRenderTarget(target);
      gl.render(drifts, new Camera());
      gl.setRenderTarget(null);
    },
    dispose() {
      target.dispose();
      drifts.geometry.dispose();
      drifts.material.dispose();
      mesh.geometry.dispose();
      mesh.material.dispose();
    },
  };
}

/** Builds and warms up everything in idle time, then hands over to <Grove>. */
function Tree({ onReady, ...props }) {
  const { gl, scene, camera } = useThree();
  const [parts, setParts] = useState(null);
  useEffect(() => {
    let cancelled = false;
    const isCancelled = () => cancelled;
    const built = [];
    const track = (part) => {
      if (part) built.push(part);
      return part;
    };
    (async () => {
      const compact = matchMedia("(max-width: 700px), (pointer: coarse)").matches;
      await idle();
      const tree = track(await inSlices(createTree(compact), isCancelled));
      const presents = !cancelled && track(await inSlices(createGifts(), isCancelled));
      if (cancelled) return;
      const sparks = track(createSparks(compact));
      await idle();
      if (cancelled) return;
      const ground = track(createGround(tree.sky));
      // Shaders compile in parallel off the main thread, then textures and
      // buffers upload one object per idle slot into the still hidden canvas.
      const objects = [ground.mesh, tree.forest, tree.root, sparks.points, ...presents.gifts.map((gift) => gift.group)];
      const everything = new Group();
      everything.add(ground.drifts, ...objects);
      await gl.compileAsync(everything, camera, scene);
      everything.clear();
      if (cancelled) return;
      ground.bake(gl);
      for (const texture of [...tree.textures, ...presents.textures]) {
        await idle();
        if (cancelled) return;
        gl.initTexture(texture);
      }
      for (const object of objects) {
        await idle();
        if (cancelled) return;
        scene.add(object);
        gl.render(scene, camera);
        scene.remove(object);
      }
      setParts({ tree, presents, sparks, ground });
    })().catch((error) => {
      if (cancelled) return;
      setParts(() => {
        throw error; // hand it to the boundary around the canvas
      });
    });
    return () => {
      cancelled = true;
      setParts(null);
      built.forEach((part) => part.dispose());
    };
  }, [gl, scene, camera]);
  return (
    <>
      <hemisphereLight name="sky" args={["#b9cdf0", "#5d5a6b", 0.55]} />
      <directionalLight position={[-5, 7, 6]} intensity={1.25} color="#c4dbff" />
      <pointLight name="hearth" position={[0, 2.1, 3.6]} intensity={2} color="#ffb765" distance={11} decay={1.7} />
      {parts && <Grove {...parts} {...props} onReady={onReady} />}
    </>
  );
}

function Grove({ tree, presents, sparks, ground, control, reduced, onReady, onSlow, onPower, onLit, onGiftHover, onGiftOpen }) {
  const { gl, scene, camera, size, viewport } = useThree();
  const state = useRef({
    time: 0,
    power: 0,
    flash: 0,
    spread: 0,
    lit: false,
    spin: 0,
    velocity: 0,
    rockets: [],
    barrage: 0,
    hovered: -1,
    press: null, // pointer currently down on the tree
    tap: null, // the same press, kept for the click that follows it
    touch: 0,
    reported: -1,
    samples: 0,
    sampled: 0,
    slow: 0,
    pointer: { x: 0, y: 0 },
    view: { x: 0, y: 3, z: 14, left: -7, right: 4, top: 6.2 },
    look: { x: 0, y: 0, z: 0 },
  }).current;
  const light = useMemo(() => scene.getObjectByName("hearth"), [scene]);
  const sky = useMemo(() => scene.getObjectByName("sky"), [scene]);

  // Fit star to gifts between the header and the tag links. Wide screens leave
  // the left half for the copy; phones put the tree on top.
  useEffect(() => {
    const { width, height } = size;
    const phone = width < 820;
    const above = phone ? 100 : 112;
    const below = phone ? 22 : 92;
    const span = phone ? 2.3 : 2.75;
    presents.arrange(span, phone ? 0.86 : 1);
    const tangent = Math.tan(MathUtils.degToRad(17));
    const byHeight = (6.75 * height) / (height - above - below) / (2 * tangent);
    const room = phone ? 0.5 : 0.3; // share of the width right of the trunk
    const byWidth = 2.5 + ((span + 0.55) * height) / (2 * tangent * room * width);
    const distance = Math.max(byHeight, byWidth, 11);
    const half = distance * tangent;
    const perPixel = (half * 2) / height;
    state.view = {
      y: 3.1,
      z: distance,
      left: -width * (1 - room) * perPixel,
      right: width * room * perPixel,
      top: 2.62 + half - above * 0.4 * perPixel,
    };
    camera.fov = 34;
    camera.setViewOffset(width, height, -width * (0.5 - room), -(above - below) / 2, width, height);
    camera.updateProjectionMatrix();
  }, [camera, size, presents, state]);

  // On phones the snow melts into the copy below it.
  useEffect(() => {
    ground.uniforms.uFade.value = size.width < 820 ? size.height * 0.16 * viewport.dpr : 1;
  }, [ground, size, viewport.dpr]);

  // One hidden frame uploads the buffers before anybody scrolls here.
  useEffect(() => {
    gl.render(scene, camera);
    onReady();
  }, [gl, scene, camera, onReady]);

  // Drags and releases are followed on the window so they can leave the tree.
  useEffect(() => {
    const onMove = (event) => {
      if (event.pointerType !== "touch") {
        state.pointer.x = (event.clientX / innerWidth) * 2 - 1;
        state.pointer.y = (event.clientY / innerHeight) * 2 - 1;
      }
      const { press } = state;
      if (!press || press.id !== event.pointerId) return;
      const dx = event.clientX - press.x;
      press.x = event.clientX;
      press.moved += Math.abs(dx) + Math.abs(event.clientY - press.y);
      press.y = event.clientY;
      state.velocity = MathUtils.clamp(state.velocity + dx * 0.02, -7, 7);
      if (Math.abs(dx) > 5) sound.sleighBells(0.7);
    };
    const onEnd = () => {
      state.press = null;
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    const ends = ["pointerup", "pointercancel", "blur"];
    ends.forEach((name) => window.addEventListener(name, onEnd));
    return () => {
      window.removeEventListener("pointermove", onMove);
      ends.forEach((name) => window.removeEventListener(name, onEnd));
    };
  }, [state]);

  const setCursor = (value) => {
    gl.domElement.style.cursor = value;
  };

  /** Sends a rocket up; without a target it picks a patch of open sky. */
  const launch = (delay = 0, target = null, shape = null) => {
    const { left, right, top } = state.view;
    const depth = -3 - Math.random() * 2.5;
    // Mostly beside the tree, where the burst is not hidden behind it.
    const side = Math.random() < (right > 3.2 ? 0.55 : 0.5) ? -1 : 1;
    const x = side < 0 ? -between(1.6, Math.min(5.2, -left - 0.6)) : between(1.3, Math.max(1.6, right - 0.4));
    const to = target ?? new Vector3(x * 1.15, between(top * 0.62, top - 0.9), depth);
    state.rockets.push({ at: state.time + delay, from: new Vector3(to.x + between(-0.7, 0.7), 0.1, to.z), to, shape, flown: 0 });
  };

  const burst = (at, shape) => {
    const { time } = state;
    const tint = pick(FIREWORK_COLORS);
    const kind = shape ?? pick(["peony", "peony", "ring", "willow", "willow", "snowflake", "star"]);
    if (kind === "willow") sparks.explode(at, { count: 100, speed: 3.7, tint: "#ffb84d", second: "#ffe9b8", time, life: 2.9, trail: 9, gravity: 0.34, size: 0.8 });
    else if (kind === "snowflake") sparks.explode(at, { shape: kind, count: 260, speed: 4, tint: "#a9dcff", time, life: 2.1, trail: 2, gravity: 0.12, size: 0.75 });
    else if (kind === "star") sparks.explode(at, { shape: kind, count: 190, speed: 3.8, tint: "#ffcf6b", time, life: 2, trail: 3, gravity: 0.16, size: 0.8 });
    else if (kind === "ring") {
      sparks.explode(at, { shape: kind, count: 120, speed: 4.2, tint, time });
      sparks.explode(at, { count: 40, speed: 1.8, tint: pick(FIREWORK_COLORS), time, life: 1.4, trail: 2 });
    } else sparks.explode(at, { count: 130, speed: between(3.3, 4.5), tint, second: pick(FIREWORK_COLORS), time, trail: 6 });
    const flash = new Color(kind === "willow" || kind === "star" ? "#ffb84d" : kind === "snowflake" ? "#8fc8ff" : tint);
    tree.sky.lerp(flash, 0.8).multiplyScalar(0.8);
    sound.firework(MathUtils.clamp(at.x / 5, -1, 1));
  };

  const ignite = () => {
    const { time } = state;
    state.lit = true;
    state.power = 1;
    state.flash = reduced ? 0 : 1;
    state.touch = 0;
    control.holding = false;
    sound.ignite();
    onLit(true);
    if (reduced) return;
    const crown = new Vector3(0, STAR_Y, 0);
    sparks.explode(crown, { count: 210, speed: 5.2, tint: "#ffd27a", time, life: 2.4, trail: 7 });
    sparks.explode(crown, { shape: "star", count: 200, speed: 3.4, tint: "#fff1cf", time, life: 1.5, trail: 2, gravity: 0.1 });
    // An opening salvo, then a finale.
    ["willow", "peony", "snowflake", "peony", "ring", "willow", "star", "peony"].forEach((shape, i) => launch(0.35 + i * 0.38 + Math.random() * 0.2, null, shape));
    for (let i = 0; i < 5; i++) launch(3.9 + i * 0.13, null, "willow");
  };

  /** Knocks loose snow off the boughs around a height. */
  const shakeSnow = (count, low = 0.05, high = 0.95) => {
    const at = new Vector3();
    const velocity = new Vector3();
    for (let i = 0; i < count; i++) {
      const v = between(low, high);
      const angle = Math.random() * TAU;
      const radius = boughRadius(v) * between(0.8, 1.05);
      at.set(Math.cos(angle) * radius, boughY(v), Math.sin(angle) * radius);
      velocity.set(Math.cos(angle) * between(0.1, 0.5), between(-0.4, 0.2), Math.sin(angle) * between(0.1, 0.5));
      sparks.spark(at, velocity, "#cfe2ff", { time: state.time + Math.random() * 0.25, life: between(0.8, 1.9), size: between(0.35, 0.8), gravity: 0.55 });
    }
  };

  const openGift = (index) => {
    const gift = presents.gifts[index];
    if (state.time - gift.opened < 1) return;
    gift.opened = state.time;
    if (!reduced) {
      const at = gift.group.position.clone().setY(gift.height + 0.15);
      sparks.explode(at, { count: 60, speed: 1.7, tint: projects[index].light, second: "#ffe9b8", time: state.time, life: 1.1, trail: 3, size: 0.6, squash: 1.7 });
    }
    onGiftOpen(index, reduced ? 0 : 420);
  };

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    state.time += dt;
    // Two slow stretches in a row, not one hiccup, ask for fewer pixels.
    state.sampled += Math.min(rawDelta, 0.1);
    if (++state.samples === 40) {
      state.slow = state.sampled / 40 > 1 / 48 ? state.slow + 1 : 0;
      state.samples = state.sampled = 0;
      if (state.slow === 2) {
        state.slow = 0;
        onSlow();
      }
    }
    const { time, press } = state;
    const motion = reduced ? 3 : time; // freezes every ambient loop

    if (control.reset) {
      control.reset = false;
      state.lit = false;
      state.rockets.length = 0;
    }
    if (control.ignite) {
      control.ignite = false;
      if (!state.lit) ignite();
    }
    // A finger on the tree may be about to scroll, so give it a moment.
    if (press && !state.lit && time - press.at > (press.touch ? 0.16 : 0) && press.moved < 24) control.holding = true;

    if (state.lit) {
      state.power = 1;
      // Holding the button keeps the sky busy.
      if (control.holding && !reduced && time > state.barrage) {
        state.barrage = time + 0.24;
        launch();
      }
    } else if (control.holding) {
      state.power = Math.min(1, state.power + dt / (reduced ? 0.4 : CHARGE_SECONDS));
      sound.charge(state.power);
      if (!reduced) {
        // Sparks fly off the rising edge.
        const v = Math.min(0.99, state.power * 1.1);
        const at = new Vector3();
        const velocity = new Vector3();
        for (let i = 0; i < 4; i++) {
          const angle = Math.random() * TAU;
          at.set(Math.cos(angle), 0, Math.sin(angle)).multiplyScalar(boughRadius(v) * 1.02).setY(boughY(v));
          velocity.set(Math.cos(angle) * between(0.3, 1.2), between(0.6, 1.9), Math.sin(angle) * between(0.3, 1.2));
          sparks.spark(at, velocity, pick(["#ffc561", "#ffe2a0", "#ff9a4a"]), { time, life: between(0.4, 0.9), size: between(0.3, 0.75), gravity: 0.7 });
        }
      }
      if (state.power >= 1) ignite();
    } else if (state.power > 0) {
      sound.chargeEnd();
      state.power = Math.max(0, state.power - dt * 0.55);
    }
    const shown = Math.round(state.power * 100);
    if (shown !== state.reported) {
      state.reported = shown;
      onPower(state.power);
    }
    if (control.launch) {
      control.launch = false;
      if (reduced) {
        // No fireworks here: the button hangs ornaments on the near side instead.
        const v = between(0.08, 0.8);
        const radius = boughRadius(v);
        const angle = Math.PI / 2 + state.spin + between(-1, 1);
        tree.hang(new Vector3(Math.cos(angle) * radius, boughY(v), Math.sin(angle) * radius), between(0.1, 0.145));
        sound.bulb(60 + Math.floor(v * 16));
      } else {
        state.barrage = time + 0.5;
        for (let i = 0; i < 3; i++) launch(i * 0.16);
      }
    }

    state.flash = MathUtils.damp(state.flash, 0, 0.95, dt);
    state.spread = state.lit ? Math.min(1, state.spread + dt / (reduced ? 0.4 : 3.4)) : Math.max(0, state.spread - dt * 1.2);
    tree.sky.multiplyScalar(Math.exp(-dt * 2.6));
    state.rockets = state.rockets.filter((rocket) => {
      if (time < rocket.at) return true;
      const t = Math.min(1, (time - rocket.at) / 0.62);
      const ease = 1 - (1 - t) ** 2;
      const at = rocket.from.clone().lerp(rocket.to, ease);
      if (t >= 1) {
        burst(at, rocket.shape);
        return false;
      }
      for (let i = 0; i < 3; i++) {
        sparks.spark(at, new Vector3(between(-0.12, 0.12), between(-0.9, 0), 0), "#ffc27a", { time, life: between(0.25, 0.6), size: i ? 0.3 : 0.75, gravity: 0.3 });
      }
      return true;
    });

    state.velocity *= Math.exp(-dt * 2.2);
    if (!reduced && Math.abs(state.velocity) > 4 && Math.random() < 0.5) shakeSnow(3);
    state.spin += (state.velocity + (reduced ? 0 : 0.1 + 0.9 * state.flash)) * dt;
    tree.root.rotation.y = state.spin;
    const strain = state.lit || reduced || !control.holding ? 0 : state.power ** 2;
    tree.star.rotation.y = -state.spin; // the star keeps facing the visitor
    tree.root.rotation.z = Math.sin(time * 46) * 0.0045 * strain - state.velocity * 0.004;
    tree.touch.w = MathUtils.damp(tree.touch.w, state.touch, 7, dt);
    tree.update({ time, motion, power: state.power, flash: state.flash, spread: state.spread });
    sparks.flush(time);

    const { uniforms } = ground;
    uniforms.uPower.value = state.power;
    uniforms.uFlash.value = state.flash;
    uniforms.uTime.value = motion;
    if (light) light.intensity = 1.5 + 34 * state.power + 60 * state.flash;
    if (sky) sky.intensity = 0.55 + 0.9 * state.power + 1.1 * state.flash;

    // The camera leans with the pointer, pushes in as it charges and is
    // thrown back when the star goes off.
    const { view, look } = state;
    const follow = reduced ? 0 : 1;
    look.x = MathUtils.damp(look.x, state.pointer.x * 0.42 * follow, 2.6, dt);
    look.y = MathUtils.damp(look.y, -state.pointer.y * 0.2 * follow, 2.6, dt);
    look.z = MathUtils.damp(look.z, (state.lit ? 0.55 * state.flash : -0.8 * state.power ** 1.5) * follow, state.lit ? 7 : 4, dt);
    camera.position.set(look.x, view.y + look.y, view.z + look.z);
    camera.lookAt(0, 2.62, 0);

    presents.gifts.forEach((gift, i) => {
      const opening = !reduced && time - gift.opened < 0.7;
      const target = opening ? 1.7 : state.hovered === i || control.gift === i ? 1 : 0;
      gift.hover = reduced ? target : MathUtils.damp(gift.hover, target, opening ? 13 : 9, dt);
      const h = gift.hover;
      // They hop as the ring of light runs under them.
      const wave = state.lit ? Math.exp(-(((1 - state.flash) * 13 - gift.group.position.length()) ** 2) * 0.5) * MathUtils.smoothstep(state.flash, 0.05, 0.5) : 0;
      gift.group.position.y = 0.05 * h + 0.3 * wave;
      gift.group.scale.setScalar(gift.scale * (1 + 0.08 * h));
      gift.lid.position.y = gift.height + 0.26 * h + (reduced ? 0 : 0.02 * Math.min(1, h) * Math.sin(time * 9));
      gift.lid.rotation.z = -0.24 * h;
      gift.paper.emissiveIntensity = 0.1 * h;
      gift.glow.opacity = Math.min(1, h);
      gift.beam.opacity = Math.min(0.75, 0.5 * h);
      gift.glow.visible = gift.beam.visible = h > 0.01;
      gift.tag.color.setScalar(0.62 + 0.38 * Math.max(state.power, Math.min(1, h)));
      uniforms.uGifts.value[i].set(gift.group.position.x, gift.group.position.z, gift.width * 0.72 * gift.scale, Math.min(1.4, h));
    });
  });

  const hoverGift = (index) => {
    if (state.hovered === index) return;
    state.hovered = index;
    setCursor(index >= 0 ? "pointer" : "");
    onGiftHover(index);
    if (index >= 0) sound.hover((index - 3) * 0.2);
  };

  return (
    <>
      <primitive object={ground.mesh} />
      <primitive object={tree.forest} />
      {/* Never drawn: taps that miss the tree land here and set off a rocket. */}
      <mesh
        position={[0, 4, -4]}
        visible={false}
        onClick={(event) => {
          if (!state.lit || reduced || event.delta > 8) return;
          launch(0, event.point.clone().setY(Math.max(2.6, event.point.y)));
        }}
      >
        <planeGeometry args={[60, 30]} />
        <meshBasicMaterial />
      </mesh>
      <primitive
        object={tree.root}
        onPointerOver={() => setCursor(state.lit ? "grab" : "pointer")}
        onPointerOut={() => {
          state.touch = 0;
          if (state.hovered < 0) setCursor("");
        }}
        onPointerMove={(event) => {
          if (event.pointerType === "touch") return;
          // Bulbs near the pointer wake up, a hint of what holding does.
          const { point } = event;
          state.touch = state.lit ? 0.5 : 0.85;
          tree.touch.set(point.x, point.y, point.z, tree.touch.w);
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          state.press = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: 0, at: state.time, touch: event.pointerType === "touch", lit: state.lit };
          state.tap = state.press;
        }}
        onClick={(event) => {
          event.stopPropagation();
          const { tap } = state;
          // The press that lit the tree must not also hang an ornament.
          if (!tap || tap.moved > 8 || tap.lit !== state.lit) return;
          const { point } = event;
          if (!state.lit) {
            // A quick tap on the dark tree only shakes it.
            if (state.time - tap.at < 0.35 && !reduced) {
              shakeSnow(70);
              state.velocity += 0.8 * (point.x < 0 ? 1 : -1);
              sound.shake(point.x / 4);
            }
            return;
          }
          const v = MathUtils.clamp((point.y - FOOT) / (HEIGHT - FOOT), 0, 1);
          const local = tree.root.worldToLocal(point.clone());
          const ornament = tree.hang(local, between(0.1, 0.145), state.time);
          if (ornament && !reduced) {
            const at = tree.root.localToWorld(new Vector3(ornament.x, ornament.y, ornament.z));
            sparks.explode(at, { count: 26, speed: 1, time: state.time, life: 0.8, trail: 2, size: 0.55 });
          }
          sound.bulb(60 + [0, 2, 4, 7, 9, 12, 14, 16][Math.min(7, Math.floor(v * 8))]);
        }}
      />
      <primitive object={sparks.points} />
      {presents.gifts.map((gift, index) => (
        <primitive
          key={projects[index].id}
          object={gift.group}
          onPointerOver={(event) => {
            event.stopPropagation();
            if (event.pointerType !== "touch") hoverGift(index);
          }}
          onPointerOut={() => hoverGift(-1)}
          onPointerMove={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            if (event.delta > 8) return;
            hoverGift(-1);
            openGift(index);
          }}
        />
      ))}
    </>
  );
}

const MAX_RATIO = 1.25;
// Share of that resolution to fall back through when frames take too long.
const STEPS = [1, 0.82, 0.66];

export default function TreeScene({ active, ...props }) {
  const [ready, setReady] = useState(false);
  const [step, setStep] = useState(0);
  const onReady = useCallback(() => setReady(true), []);
  const onSlow = useCallback(() => setStep((value) => Math.min(STEPS.length - 1, value + 1)), []);
  return (
    <Canvas
      className={ready ? "is-ready" : undefined}
      frameloop={active && ready ? "always" : "never"}
      dpr={Math.min(window.devicePixelRatio || 1, MAX_RATIO) * STEPS[step]}
      camera={{ fov: 34, near: 0.1, far: 60, position: [0, 3, 14] }}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      resize={{ scroll: false }}
      onCreated={({ gl }) => {
        gl.toneMapping = ACESFilmicToneMapping;
        gl.setClearColor("#000000", 0);
      }}
      style={{ touchAction: "pan-y" }}
    >
      <Tree {...props} onReady={onReady} onSlow={onSlow} />
    </Canvas>
  );
}
