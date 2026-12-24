"use client";

// The orbital collection. Every frame maps the shell's `runtime` (scroll
// progress, focus, gestures, hover) onto the camera, the light axis, the
// meteors and the Earth finale, and writes DOM-facing results (label
// positions, copy opacity, environment parallax) straight back to elements
// the shell registered on `runtime`. Rendering is on demand.
import { useEffect, useMemo } from "react";
import { addAfterEffect, useFrame, useThree } from "@react-three/fiber";
import {
  Color,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  MathUtils,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  Triangle,
  Vector3,
} from "three";
import { projects } from "@/data/projects";
import { site } from "@/data/site";
import {
  canActivate,
  dragTarget,
  gestureTransform,
  interpolateAngle,
  meteorGestureTransform,
  moveGesture,
  orbitTransform,
  sceneIndices,
} from "@/lib/gestures";
import { sound } from "@/lib/holiday/sound";
import { baubleLanding, createBauble, createHolidayEnvironment, createLogoMedallion, createMedallionPlacement } from "@/lib/scene/bauble";
import { createEarth, earthFraming, EARTH_RADIUS, IMPACT_NORMAL } from "@/lib/scene/earth";
import { createLightAxis } from "@/lib/scene/lightAxis";
import { createLivingSpace } from "@/lib/scene/livingSpace";
import { createMeteor, disposeObject, maxLocalRadius } from "@/lib/scene/meteor";
import {
  createBadgePlacement,
  createConstellation,
  createLogoBadge,
  createMoons,
  createStudioEnvironment,
} from "@/lib/scene/details";
import {
  finale as finalePhases,
  flightPath,
  journey,
  lcg,
  smooth01,
  spectrum,
  stationPosition,
  stationT,
} from "@/lib/scene/timeline";
import { createWinter, STAR_Y } from "@/lib/scene/winter";

const COUNT = projects.length;
const { lastProject: LAST, rig: RIG, earth: EARTH } = sceneIndices(COUNT);

// Scroll smoothing: spring stiffness and max step per input type.
const SMOOTHING = { pointer: 6, touch: 14 };
const MAX_STEP = { pointer: 0.05, touch: 0.1 };
// Adaptive quality: watch frame times and drop DPR when the device struggles.
const QUALITY_DESKTOP = { frames: 180, slowFrame: 0.024, idleGap: 0.2, repeat: false, rule: "average" };
const QUALITY_TOUCH = { frames: 120, slowFrame: 0.022, idleGap: 0.5, repeat: true, rule: "majority" };
const SIXTY_FPS_BUDGET = 1 / 30 + 0.001;
const IDLE_SAMPLE = { window: null, lower: false };
const freshQualityWindow = () => ({ total: 0, samples: 0, slow: 0, done: false, best: Infinity });

function sampleQuality(window, delta, rules) {
  if (window.done || delta <= 0 || delta >= rules.idleGap) return { window: { ...window }, lower: false };
  const best = Math.min(window.best, delta);
  const slowThreshold = rules.rule === "average" ? rules.slowFrame : Math.max(rules.slowFrame, 1.25 * Math.min(best, SIXTY_FPS_BUDGET));
  const next = {
    total: window.total + delta,
    samples: window.samples + 1,
    slow: window.slow + +(delta > slowThreshold),
    done: false,
    best,
  };
  if (next.samples < rules.frames) return { window: next, lower: false };
  const lower = rules.rule === "average" ? next.total / next.samples > rules.slowFrame : next.slow / next.samples > 0.5;
  return { window: { ...freshQualityWindow(), best, done: lower || !rules.repeat }, lower };
}

// The holiday scene is heavier, so it reacts faster and in smaller steps. It
// only ever steps down: resolution never bounces back and forth.
const TIERS = { pointer: [1.5, 1.25, 1, 0.8], touch: [1.25, 1, 0.8] };
const freshTier = (touch) => {
  const steps = TIERS[touch ? "touch" : "pointer"];
  const density = typeof devicePixelRatio === "undefined" ? 1 : devicePixelRatio;
  const start = steps.findIndex((dpr) => dpr <= density);
  return { steps, start, at: Math.max(0, start), total: 0, samples: 0, before: 0, stuck: 0, settle: 1.2 };
};

/** Feeds one frame time to the tier; returns whether it just stepped down. */
function stepTier(tier, delta) {
  // Skip warm-up, the frames after each change, and any pause in rendering.
  if (delta >= 0.2) tier.settle = Math.max(tier.settle, 0.3);
  if (tier.settle > 0) {
    tier.settle -= Math.min(delta, 0.05);
    tier.total = tier.samples = 0;
    return false;
  }
  // One hitch shouldn't count like a second of slowness.
  tier.total += Math.min(delta, 0.06);
  if (++tier.samples < 20 || tier.total < 0.75) return false;
  const average = tier.total / tier.samples;
  tier.total = tier.samples = 0;
  // Fewer pixels didn't help last time: the limit is elsewhere, so leave it.
  if (tier.before && average > tier.before * 0.93) tier.stuck++;
  tier.before = 0;
  if (average < 0.0205 || tier.stuck > 1 || tier.at >= tier.steps.length - 1) return false;
  tier.at++;
  tier.before = average;
  tier.settle = 0.3;
  return true;
}

const clampLabel = (value, min, max) => Math.max(min, Math.min(max, value));
const overlaps = (a, b) => a.x < b.x + b.width + 8 && a.x + a.width + 8 > b.x && a.y < b.y + b.height + 6 && a.y + a.height + 6 > b.y;

// A nudged ornament swings on its thread and settles, like a real one.
const SWING = { stiffness: 11, damping: 0.95, kick: 0.3, thread: 2.1 };

// What was last written to each element, so a frame only touches what changed.
const written = new WeakMap();
const changed = (element, key, value) => {
  let last = written.get(element);
  if (!last) written.set(element, (last = {}));
  if (last[key] === value) return false;
  last[key] = value;
  return true;
};
const setStyle = (element, key, value) => {
  if (changed(element, key, value)) element.style[key] = value;
};
/** Enough decimals for the eye, few enough that a settled value stops changing. */
const fixed = (value, digits = 3) => String(+value.toFixed(digits));

/** One step of a damped pendulum; returns whether it is still moving. */
function stepSwing(swing, dt) {
  const step = Math.min(dt, 1 / 30);
  for (const axis of ["x", "z"]) {
    const speed = axis === "x" ? "vx" : "vz";
    swing[speed] += (-SWING.stiffness * swing[axis] - SWING.damping * swing[speed]) * step;
    swing[axis] += swing[speed] * step;
  }
  if (Math.abs(swing.x) + Math.abs(swing.z) + Math.abs(swing.vx) + Math.abs(swing.vz) > 0.002) return true;
  swing.x = swing.z = swing.vx = swing.vz = 0;
  return false;
}

/**
 * How high the tree reaches. On phones the intro fills the upper half of the
 * screen, so there the star goes just below it.
 */
function treeTop(stage) {
  const copy = stage?.querySelector(".hero-copy");
  if (!copy || stage.clientWidth >= 700) return STAR_Y;
  const below = copy.getBoundingClientRect().bottom - stage.getBoundingClientRect().top + 32;
  // The first station's camera is at 10.5 and sees about 11.7 across.
  return MathUtils.clamp(10.5 - ((below - stage.clientHeight / 2) * 11.7) / stage.clientWidth, 5.5, STAR_Y);
}

/** Whether a label box touches an ornament on screen: its ball, or cap and bow. */
const touches = (box, { x, y, radius }) =>
  [[y, radius], [y - radius * 1.2, radius * 0.34]].some(
    ([cy, r]) => Math.hypot(x - clampLabel(x, box.x, box.x + box.width), cy - clampLabel(cy, box.y, box.y + box.height)) < r,
  );

/**
 * Places project labels under their meteors without overlapping. With `beside`,
 * a label that would land on another meteor moves to the side of its own, and
 * all of them keep clear of `dock`, the toolbar's box, and of `copy`, the box
 * of the text on show.
 */
function layoutLabels(anchors, width, height, phone, beside = false, dock = null, copy = null) {
  const w = phone ? 152 : 204;
  const h = phone ? 60 : 58;
  const maxX = Math.max(16, width - w - 16);
  const minY = Math.min(100, 0.16 * height);
  // Keeps `beside` labels above the hint, and on phones below the headline too.
  const [floor, ceiling] = phone ? [0.4 * height, (dock?.y ?? height - 130) - 44 - h] : [0, height - 70 - h];
  const placed = [];
  for (const anchor of [...anchors].sort((a, b) => a.id - b.id)) {
    const x = clampLabel(anchor.x - w / 2, 16, maxX);
    const y = Math.max(anchor.y, minY);
    if (beside) {
      const { disc } = anchor;
      // Its meteor has left through the top: no label without an ornament.
      if (disc.y + disc.radius * 0.5 < minY) continue;
      const middle = Math.max(minY, disc.y - h / 2);
      const spot = [
        { x, y },
        // The label's text is centred in its box, so tuck the box in a little.
        { x: disc.x + disc.radius - 18, y: middle },
        { x: disc.x - disc.radius - w + 18, y: middle },
        { x: disc.x + disc.radius * 0.8, y: disc.y + disc.radius * 0.6 },
        { x: disc.x - disc.radius * 0.8 - w, y: disc.y + disc.radius * 0.6 },
      ]
        .map((candidate) => ({ ...anchor, ...candidate, width: w, height: h }))
        .find((c) => c.x >= 0 && c.x + w <= width && c.y > floor && c.y < ceiling && !(dock && overlaps(c, dock)) && !(copy && overlaps(c, copy)) && placed.every((p) => !overlaps(c, p)) && anchors.every((other) => other === anchor || !touches(c, other.disc)));
      // Nowhere clear: better no label than one printed over another ornament.
      if (spot) placed.push(spot);
      continue;
    }
    const candidates = [];
    for (const dy of [0, h + 8, (h + 8) * 2]) {
      for (const dx of [0, w + 10, -w - 10]) {
        candidates.push({ ...anchor, x: clampLabel(x + dx, 16, maxX), y: y + dy, width: w, height: h });
      }
    }
    candidates.sort((a, b) => Math.hypot(a.x - x, (a.y - y) * 1.15) - Math.hypot(b.x - x, (b.y - y) * 1.15));
    placed.push(candidates.find((c) => placed.every((p) => !overlaps(c, p))) ?? candidates[0]);
  }
  return placed;
}

/** Far-field asteroid belt drifting behind the gallery. */
function Asteroids({ runtime }) {
  const belt = useMemo(() => {
    const random = lcg(391);
    const geometry = new IcosahedronGeometry(1, 1);
    const position = geometry.attributes.position;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      const y = position.getY(i);
      const z = position.getZ(i);
      const bump = 0.88 + Math.sin(11 * x + 6 * y) * Math.cos(9 * z) * 0.16;
      position.setXYZ(i, x * bump, y * bump, z * bump);
    }
    geometry.computeVertexNormals();
    const mesh = new InstancedMesh(geometry, new MeshStandardMaterial({ color: "#404a56", roughness: 0.65, metalness: 0.7 }), 36);
    const dummy = new Object3D();
    for (let i = 0; i < 36; i++) {
      dummy.position.set((random() - 0.5) * 20, 24 * random() - 17, -(9 * random()) - 0.8);
      dummy.rotation.set(6 * random(), 6 * random(), 6 * random());
      dummy.scale.setScalar(0.015 + 0.075 * Math.pow(random(), 3));
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    mesh.raycast = () => {};
    return mesh;
  }, []);

  useFrame(() => {
    belt.rotation.y = 0.18 * runtime.smoothProgress;
    belt.position.x = 0.015 * runtime.pointer.x;
  });
  useEffect(
    () => () => {
      belt.geometry.dispose();
      belt.material.dispose();
      belt.dispose();
    },
    [belt],
  );
  return <primitive object={belt} />;
}

/** Furthest distance along `direction` at which the meteor no longer intersects Earth. */
function impactDistance(meteor, direction, margin = 0.006) {
  meteor.updateWorldMatrix(true, true);
  const inverse = meteor.matrixWorld.clone().invert();
  const relative = new Matrix4();
  const point = new Vector3();
  const vertices = [];
  let reach = 0;
  meteor.traverseVisible((child) => {
    if (!(child instanceof Mesh)) return;
    relative.multiplyMatrices(inverse, child.matrixWorld);
    const position = child.geometry.getAttribute("position");
    const index = child.geometry.getIndex();
    for (let i = 0; i < (index?.count ?? position.count); i++) {
      point.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(relative).multiplyScalar(0.48);
      vertices.push(point.x, point.y, point.z);
      reach = Math.max(reach, point.length());
    }
  });
  const triangle = new Triangle();
  const closest = new Vector3();
  const centre = new Vector3();
  const axis = direction.clone().normalize();
  const limit = (EARTH_RADIUS + margin) ** 2;
  const clear = (distance) => {
    centre.copy(axis).multiplyScalar(-distance);
    for (let i = 0; i < vertices.length; i += 9) {
      triangle.a.fromArray(vertices, i);
      triangle.b.fromArray(vertices, i + 3);
      triangle.c.fromArray(vertices, i + 6);
      triangle.closestPointToPoint(centre, closest);
      if (closest.distanceToSquared(centre) < limit) return false;
    }
    return true;
  };
  let low = EARTH_RADIUS;
  let high = EARTH_RADIUS + reach + margin;
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) * 0.5;
    if (clear(mid)) high = mid;
    else low = mid;
  }
  return high;
}

export function OrbitScene({ runtime, onProgress, onReady, onError, onSelect, exploreTouch, onChapter, onFinale }) {
  const { gl, scene, camera, size, invalidate, setDpr, events } = useThree();

  const scratch = useMemo(() => ({ projected: new Vector3(), corner: new Vector3(), lookTarget: new Vector3() }), []);
  const starY = useMemo(() => treeTop(runtime.stage), [runtime]);
  const lightAxis = useMemo(() => createLightAxis(stationT(LAST), site.holiday ? (15 - starY) / 30 : 0), [starY]);
  const rig = lightAxis.root;
  // No city markers on the globe — just Earth, its atmosphere and the impact pulse.
  const earth = useMemo(() => createEarth([], undefined, site.holiday), []);
  const framing = useMemo(() => earthFraming(size.width, size.height, EARTH_RADIUS), [size.width, size.height]);
  const space = useMemo(() => {
    const created = createLivingSpace();
    // The winter sky brings its own aurora; don't pay for two.
    if (site.holiday) created.root.getObjectByName("Living space aurora").visible = false;
    return created;
  }, []);
  const flightStart = useMemo(() => new Vector3(), []);
  const constellation = useMemo(() => createConstellation(COUNT), []);
  const stations = useMemo(() => projects.map((_, i) => stationPosition(i)), []);
  const orbitPoint = useMemo(() => new Vector3(), []);
  const stationWorld = useMemo(() => new Vector3(), []);
  const lightColors = useMemo(() => projects.map((p) => new Color(p.light ?? "#91bcff")), []);
  const axisAccent = useMemo(() => new Color(), []);
  const moons = useMemo(() => (site.holiday ? createMoons(lightColors, 24, 16) : createMoons(lightColors)), [lightColors]);
  const landingGlow = useMemo(() => new Color(0.3, 1, 0.72), []);
  const meteors = useMemo(() => {
    const shapes = new Map();
    return projects.map((project) => (site.holiday ? createBauble(project, shapes) : createMeteor(project)));
  }, []);
  const meteorRoots = useMemo(() => meteors.map((m) => m.root), [meteors]);
  const materialStates = useMemo(
    () =>
      meteorRoots.map((root) => {
        const states = [];
        const seen = new Set();
        root.traverse((child) => {
          if (!(child instanceof Mesh)) return;
          for (const material of Array.isArray(child.material) ? child.material : [child.material]) {
            if (material instanceof MeshStandardMaterial && material.name.startsWith("Meteor ") && !seen.has(material)) {
              seen.add(material);
              states.push({ material, color: material.color.clone(), emissive: material.emissive.clone(), intensity: material.emissiveIntensity });
            }
          }
        });
        return states;
      }),
    [meteorRoots],
  );
  const holders = useMemo(() => projects.map(() => new Group()), []);
  const closedRadii = useMemo(() => meteorRoots.map(maxLocalRadius), [meteorRoots]);
  const hoverPads = useMemo(() => meteorRoots.map((root) => Number(root.userData.hoverEnvelopePadding)), [meteorRoots]);
  const maxHoverRadius = useMemo(() => Math.max(...closedRadii.map((r, i) => r + hoverPads[i])), [closedRadii, hoverPads]);
  const maxOpenRadius = useMemo(() => Math.max(...meteorRoots.map((root) => Number(root.userData.maxOpenRadius))), [meteorRoots]);
  const landingDistance = useMemo(
    () => (site.holiday ? baubleLanding(EARTH_RADIUS, 0.48) : impactDistance(meteorRoots[LAST], IMPACT_NORMAL)),
    [meteorRoots],
  );
  // Added after every radius above is measured, so the caps don't change framing.
  const winter = useMemo(() => {
    if (!site.holiday) return null;
    const compact = matchMedia("(max-width: 700px), (pointer: coarse)").matches;
    return createWinter({ meteors: meteorRoots, lastStationY: stations[LAST].y, compact, starY });
  }, [meteorRoots, stations, starY]);
  const placeBadge = useMemo(() => projects.map(() => null), []);
  const showBadge = useMemo(() => projects.map(() => null), []);
  const tetherStart = useMemo(() => projects.map((_, i) => spectrum(stationT(i), new Color())), []);
  const tetherEnd = useMemo(() => projects.map((_, i) => spectrum(stationT(i) + 0.14, new Color())), []);

  const state = useMemo(
    () => ({
      time: 0,
      assetsReady: false,
      shadersReady: false,
      spaceTime: 0,
      effectTime: 0,
      pointer: { x: 0, y: 0 },
      burst: { x: 0, y: 0, age: 99 },
      burstSequence: 0,
      burstAt: -99,
      earthSequence: 0,
      earthAt: -99,
      finaleSpin: new Quaternion(),
      focused: -1,
      weights: projects.map(() => 0),
      hoverWeights: projects.map(() => 0),
      swings: projects.map(() => ({ x: 0, z: 0, vx: 0, vz: 0 })),
      pointerInside: false,
      qualityWindow: freshQualityWindow(),
      tier: freshTier(typeof matchMedia !== "undefined" && matchMedia("(max-width: 700px), (pointer: coarse)").matches),
      drawn: false,
      dock: null,
      introBox: null,
      chapterBox: null,
      touch: typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches,
      quality: typeof matchMedia !== "undefined" && matchMedia("(max-width: 700px), (pointer: coarse)").matches ? 1.25 : 1.5,
      lastFocus: 0,
      hovered: -1,
      capture: null,
    }),
    [],
  );

  // Before the shader warm-up below, so the trimmings compile with the rest.
  useEffect(() => winter?.attach(rig), [winter, rig]);

  // Embedded logo badges, one per meteor holder.
  useEffect(() => {
    let cancelled = false;
    const badges = holders.map((holder, i) => {
      const badge = (site.holiday ? createLogoMedallion : createLogoBadge)(holder, projects[i], invalidate);
      placeBadge[i] = site.holiday ? createMedallionPlacement(holder, badge.group) : createBadgePlacement(holder, badge.group, closedRadii[i]);
      showBadge[i] = badge.setPresence;
      return badge;
    });
    Promise.all(badges.map((b) => b.ready)).then(() => {
      if (cancelled) return;
      badges.forEach((b) => b.prepareTexture(gl));
      state.assetsReady = true;
      invalidate();
    });
    return () => {
      cancelled = true;
      state.assetsReady = false;
      badges.forEach((badge, i) => {
        placeBadge[i] = null;
        showBadge[i] = null;
        badge.dispose();
      });
    };
  }, [holders, closedRadii, invalidate, placeBadge, showBadge, gl, state]);

  useEffect(() => {
    const coarse = matchMedia("(pointer: coarse)");
    const sync = () => {
      state.touch = coarse.matches;
    };
    coarse.addEventListener("change", sync);
    return () => coarse.removeEventListener("change", sync);
  }, [state]);

  // Environment, shader warm-up, readiness and global gesture safety nets.
  useEffect(() => {
    let alive = true;
    let environment = null;
    state.shadersReady = state.drawn = false;
    // Nothing is drawn until every shader is linked: drawing earlier would
    // wait for them on the main thread. The holiday scene also takes a breath
    // between its bigger steps, so the page stays responsive while it loads.
    const breathe = () => (site.holiday ? new Promise((resolve) => setTimeout(resolve)) : null);
    const prepare = async () => {
      onProgress?.(1);
      await breathe();
      if (!alive) return;
      environment = site.holiday ? await createHolidayEnvironment(gl) : createStudioEnvironment(gl);
      if (!alive) return environment.dispose();
      scene.environment = environment.texture;
      scene.environmentIntensity = 1.25;
      onProgress?.(2);
      await breathe();
      if (!alive) return;
      await Promise.all([gl.compileAsync(scene, camera), winter?.compile(gl)]);
      if (!alive) return;
      onProgress?.(3);
      state.shadersReady = true;
      state.tier.settle = 1.2;
      invalidate();
    };
    prepare().catch(() => alive && onError());

    const contextLost = (event) => {
      event.preventDefault();
      onError();
    };
    gl.domElement.addEventListener("webglcontextlost", contextLost);

    const cancel = () => {
      const hadGesture = !!runtime.gesture;
      runtime.backgroundPress = null;
      runtime.hover = runtime.hoverLabel = -1;
      state.pointerInside = false;
      runtime.gesture = null;
      const capture = state.capture;
      state.capture = null;
      if (capture?.target.hasPointerCapture(capture.id)) capture.target.releasePointerCapture(capture.id);
      runtime.phase = runtime.selected < 0 ? "browsing" : "reading";
      gl.domElement.style.cursor = "auto";
      if (hadGesture) window.dispatchEvent(new Event("studio:restore"));
      invalidate();
    };
    const leave = () => {
      state.pointerInside = false;
      runtime.hover = -1;
      if (!runtime.gesture) gl.domElement.style.cursor = "auto";
      invalidate();
    };
    const enter = (event) => {
      state.pointerInside = event.pointerType !== "touch";
      invalidate();
    };
    const onScroll = () => {
      runtime.hover = -1;
      if (runtime.visible) invalidate();
    };
    gl.domElement.addEventListener("pointerenter", enter);
    gl.domElement.addEventListener("pointerleave", leave);
    const visibility = () => (document.hidden ? cancel() : invalidate());
    runtime.cancelGesture = cancel;

    let releaseFrame = 0;
    const release = (event) => {
      const gesture = runtime.gesture;
      if (gesture && event.pointerId === gesture.pointerId) {
        cancelAnimationFrame(releaseFrame);
        releaseFrame = requestAnimationFrame(() => {
          if (gesture && runtime.gesture === gesture) cancel();
        });
      }
    };
    window.addEventListener("pointerup", release);
    gl.domElement.addEventListener("lostpointercapture", release);
    const pointerCancel = (event) => {
      if (event.pointerId === runtime.gesture?.pointerId) cancel();
    };
    window.addEventListener("pointercancel", pointerCancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", visibility);
    runtime.invalidate = invalidate;

    let announced = false;
    const unsubscribe = addAfterEffect(() => {
      if (!announced && state.assetsReady && state.shadersReady && (state.drawn || !runtime.visible)) {
        announced = true;
        onReady();
      }
    });
    invalidate();

    return () => {
      alive = false;
      state.shadersReady = false;
      cancel();
      unsubscribe();
      runtime.cancelGesture = () => {};
      environment?.dispose();
      scene.environment = null;
      gl.domElement.removeEventListener("webglcontextlost", contextLost);
      gl.domElement.removeEventListener("pointerenter", enter);
      gl.domElement.removeEventListener("pointerleave", leave);
      window.removeEventListener("pointerup", release);
      cancelAnimationFrame(releaseFrame);
      gl.domElement.removeEventListener("lostpointercapture", release);
      window.removeEventListener("pointercancel", pointerCancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", visibility);
      runtime.invalidate = () => {};
    };
  }, [gl, scene, camera, onProgress, onReady, onError, runtime, invalidate, state, winter]);

  useEffect(
    () => () => {
      earth.dispose();
      space.dispose();
      lightAxis.dispose();
      constellation.dispose();
      moons.dispose();
      winter?.dispose();
      meteorRoots.forEach(disposeObject);
    },
    [rig, meteorRoots, constellation, lightAxis, earth, space, moons, winter],
  );

  useEffect(() => {
    earth.load((photo) => {
      // Upload it now rather than in the middle of the landing.
      gl.initTexture(photo);
      invalidate();
    });
  }, [earth, invalidate, gl]);

  useEffect(() => {
    runtime.cancelGesture();
    gl.domElement.style.touchAction = exploreTouch ? "none" : "pan-y pinch-zoom";
    invalidate();
  }, [size, exploreTouch, invalidate, gl, runtime]);

  // Boxes in the stage for the labels to avoid. The hint pushes the toolbar
  // sideways as its text changes, and the chapter's copy changes too, so all
  // of them are watched rather than measured every frame.
  useEffect(() => {
    const { stage } = runtime;
    if (!site.holiday || !stage) return;
    const [toolbar, hint, intro, chapter] = [".scene-toolbar", ".motion-hint", ".hero-copy", ".chapter-copy"].map((name) => stage.querySelector(name));
    const measure = (element, snow = 0) => {
      if (!element) return null;
      const box = element.getBoundingClientRect();
      const origin = stage.getBoundingClientRect();
      return { x: box.left - origin.left, y: box.top - origin.top - snow, width: box.width, height: box.height + snow };
    };
    const observer = new ResizeObserver(() => {
      state.dock = measure(toolbar, 12);
      state.introBox = measure(intro);
      state.chapterBox = measure(chapter);
      invalidate();
    });
    for (const element of [stage, toolbar, hint, intro, chapter]) if (element) observer.observe(element);
    return () => observer.disconnect();
  }, [runtime, state, invalidate]);

  useFrame((_, rawDelta) => {
    runtime.sceneFrames++;
    const dt = Math.min(rawDelta, 0.05);
    const phone = size.width < 700;
    state.effectTime += dt;
    if (!runtime.paused && !runtime.reduced && runtime.selected < 0 && runtime.visible) state.spaceTime += dt;
    state.pointer.x = MathUtils.damp(state.pointer.x, runtime.reduced ? 0 : runtime.pointer.x, 4, dt);
    state.pointer.y = MathUtils.damp(state.pointer.y, runtime.reduced ? 0 : runtime.pointer.y, 4, dt);
    if (runtime.backgroundBurst.sequence !== state.burstSequence) {
      state.burstSequence = runtime.backgroundBurst.sequence;
      state.burstAt = state.effectTime;
      state.burst.x = runtime.backgroundBurst.x;
      state.burst.y = runtime.backgroundBurst.y;
      winter?.kick(0.8);
    }
    state.burst.age = state.effectTime - state.burstAt;
    if (runtime.earthPulse !== state.earthSequence) {
      state.earthSequence = runtime.earthPulse;
      state.earthAt = state.effectTime;
    }
    if (runtime.selected >= 0) state.focused = runtime.selected;

    let weightsMoving = false;
    state.weights.forEach((weight, i) => {
      const target = +(state.focused === i);
      const next = runtime.reduced ? target : MathUtils.damp(weight, target, 8, dt);
      state.weights[i] = Math.abs(next - target) < 2e-4 ? target : next;
      weightsMoving ||= state.weights[i] !== target;
    });

    if (!runtime.paused && !runtime.reduced && runtime.selected < 0 && !runtime.gesture && runtime.progress <= 0.78 && runtime.smoothProgress <= 0.78 && runtime.visible) {
      state.time += dt;
    }
    if (runtime.phase !== "dragging") {
      if (!runtime.visible || runtime.reduced) runtime.smoothProgress = runtime.progress;
      else {
        const input = state.touch ? "touch" : "pointer";
        const step = Math.min(Math.max(rawDelta, 0), MAX_STEP[input]);
        runtime.smoothProgress = runtime.progress + (runtime.smoothProgress - runtime.progress) * Math.exp(-SMOOTHING[input] * step);
      }
    }

    const progress = runtime.reduced ? 0 : runtime.smoothProgress;
    const focus = runtime.focus;
    const time = state.time;
    const portraitDesktop = !phone && size.width / size.height < 1.4;
    const { gallery, station, landing } = journey(progress, COUNT);
    const exit = Math.max(journey(progress, COUNT).exit, journey(runtime.progress, COUNT).exit);

    if (runtime.stage) {
      const visibility = 1 - exit * (1 - focus);
      const shown = fixed(visibility);
      if (changed(runtime.stage, "--stage-visibility", shown)) runtime.stage.style.setProperty("--stage-visibility", shown);
      setStyle(runtime.stage, "visibility", visibility < 0.001 ? "hidden" : "visible");
    }

    const phases = finalePhases(landing);
    const rise = smooth01(landing / 0.32);
    const settle = smooth01((landing - 0.06) / 0.48);
    const inFinale = landing > 0.025;
    if (inFinale !== runtime.inFinale) {
      runtime.inFinale = inFinale;
      runtime.cancelGesture();
      onFinale(inFinale);
      if (inFinale) state.landed = false;
    }
    if (inFinale && !state.landed && phases.fusion > 0.01) {
      state.landed = true;
      if (runtime.visible && runtime.selected < 0) sound.landing();
    }
    const active = Math.min(LAST, Math.round(station));
    if (active !== runtime.activeIndex) {
      runtime.activeIndex = active;
      onChapter(active);
      winter?.kick(0.45);
      if (!inFinale && runtime.selected < 0) sound.station(active);
    }

    // Camera: descend the axis; frame the focused project; settle on Earth.
    const cameraY = 9 - 3 * station;
    const cameraX = (phone ? 0 : -0.9) * (1 - focus) * (1 - settle);
    const aspect = Math.max(0.25, size.width / size.height);
    const galleryDistance = Math.max(
      phone ? 25.2 : portraitDesktop ? 14.2 : 11.8,
      (2.65 + 1.52 * maxHoverRadius + 0.9 * !phone) / (Math.tan(Math.PI / 9) * aspect) + 2.2,
    );
    const focusDistance = phone ? 11.5 : Math.max(9.6, 2 + (1.9 + 1.06 * maxOpenRadius + 0.3) / (Math.tan(Math.PI / 9) * aspect));
    const focusFrame = 2 * (focusDistance - 2) * Math.tan(Math.PI / 9);
    const freeHeight = Math.max(1, size.height - runtime.detailPanelHeight - 36);
    const phoneFocusScale = Math.min(0.85, (focusFrame * Math.min(0.82 * aspect, (freeHeight / size.height) * 0.78)) / (2 * maxOpenRadius));
    const phoneFocusY = focusFrame * (0.5 - (12 + freeHeight / 2) / size.height);
    camera.position.set(
      cameraX,
      cameraY + (phone ? 1.5 * (1 - focus) * (1 - settle) : 0),
      MathUtils.lerp(MathUtils.lerp(galleryDistance, framing.distance - 4, settle), focusDistance, focus),
    );
    const far = Math.max(80, framing.distance + 13.6);
    if (camera.far !== far) {
      camera.far = far;
      camera.updateProjectionMatrix();
    }
    scratch.lookTarget.set(cameraX, camera.position.y, 0);
    camera.lookAt(scratch.lookTarget);
    camera.updateMatrixWorld();

    space.root.position.copy(camera.position);
    space.root.position.z -= 12;
    space.update(state.spaceTime, state.pointer, (1 - focus) * (1 - exit), runtime.reduced ? null : state.burst);

    winter?.update({
      time: state.spaceTime,
      dt,
      pointer: state.pointer,
      burst: runtime.reduced ? null : state.burst,
      strength: (1 - focus * 0.45) * (1 - exit),
      treeStrength: (1 - rise) * (1 - focus),
      progress,
      station,
    });

    const rigAngle = 1.42 * station + runtime.rotations[RIG].y + 0.35 * runtime.rotations[RIG].x + runtime.orbitOffsets[RIG];
    rig.position.set(0, 8 * rise, -(5 * focus) - 6 * rise);
    rig.rotation.set(0, rigAngle, 0);
    rig.scale.setScalar(1);
    rig.updateMatrixWorld(true);
    rig.visible = rise < 0.995 && focus < 0.99;
    constellation.lines.visible = rig.visible;

    earth.update(landing, cameraY, focus, runtime.earthRotation, runtime.reduced ? 1 : (state.effectTime - state.earthAt) / 1.7, framing, settle);
    if (runtime.earthButton) {
      const off = !earth.root.visible || exit > 0.999 || focus > 0.01;
      if (changed(runtime.earthButton, "disabled", off)) runtime.earthButton.disabled = off;
      setStyle(runtime.earthButton, "visibility", off ? "hidden" : "visible");
    }

    const lower = Math.floor(station);
    axisAccent.copy(lightColors[lower]).lerp(lightColors[Math.min(LAST, lower + 1)], station - lower);
    lightAxis.update(time, 0.88 * (1 - rise) * (1 - focus), axisAccent, gallery);

    // Background plates: cross-fade lunar → nebula → sunrise with parallax.
    runtime.environments.forEach((plate, i) => {
      if (!plate) return;
      const nebula = MathUtils.smoothstep(gallery, 0.2, 0.43);
      const sunrise = MathUtils.smoothstep(gallery, 0.62, 0.86);
      setStyle(plate, "opacity", fixed((i === 0 ? 1 : i === 1 ? nebula : sunrise) * (1 - rise)));
      const drift = runtime.reduced ? 0 : 9 * Math.sin(0.055 * state.spaceTime + i);
      const x = fixed(-state.pointer.x * (12 + 6 * i) + drift, 1);
      const y = fixed(-32 * Math.sin(progress * Math.PI * 2) - state.pointer.y * (8 + 3 * i) + 0.4 * drift, 1);
      setStyle(plate, "transform", `translate3d(${x}px,${y}px,0) scale(${fixed(1.1 + 0.06 * progress, 4)})`);
    });
    if (runtime.journey) setStyle(runtime.journey, "transform", `scaleY(${fixed(Math.max(0.025, progress))})`);
    scene.environmentRotation.y = 0.75 * progress;
    scene.environmentIntensity = 0.9 + 0.15 * Math.sin(progress * Math.PI);

    const browsing =
      runtime.visible && !runtime.paused && !runtime.reduced && runtime.phase === "browsing" && runtime.selected < 0 && !runtime.gesture && !inFinale && focus < 0.001;
    const hovered = runtime.hoverLabel >= 0 ? runtime.hoverLabel : runtime.hover;
    if (hovered !== state.hovered) {
      state.hovered = hovered;
      if (hovered >= 0 && runtime.selected < 0) sound.hover((holders[hovered].position.x - cameraX) / 5);
      if (site.holiday && hovered >= 0 && browsing) {
        // Pushed the way the pointer was travelling, and slightly away from it.
        const travel = 14 * (runtime.pointer.x - state.pointer.x);
        const push = Math.abs(travel) > 0.15 ? MathUtils.clamp(travel, -1, 1) : hovered % 2 ? 0.45 : -0.45;
        const swing = state.swings[hovered];
        swing.vz = MathUtils.clamp(swing.vz + SWING.kick * push, -SWING.kick, SWING.kick);
        swing.vx = MathUtils.clamp(swing.vx + 0.35 * SWING.kick, -SWING.kick, SWING.kick);
      }
    }
    let hoverMoving = false;
    const anchors = [];

    meteorRoots.forEach((meteor, n) => {
      const holder = holders[n];
      const isLast = n === LAST;
      const offset = station - n;
      const nearness = Math.exp(-offset * offset * 2.5);
      stationWorld.copy(stations[n]).applyMatrix4(rig.matrixWorld);

      const orbitAngle = 0.85 - 1.42 * n + runtime.orbitOffsets[n] + 0.065 * Math.sin(0.32 * time + 1.7 * n);
      orbitPoint.copy(stations[n]);
      orbitPoint.y += 0.2 * Math.sin(0.55 * time + 1.9 * n) * (1 - rise);
      orbitPoint.x += 2.65 * Math.sin(orbitAngle);
      orbitPoint.z += 2.65 * Math.cos(orbitAngle);
      orbitPoint.applyMatrix4(rig.matrixWorld);
      if (isLast && landing > 0) {
        orbitPoint.y -= 8 * rise;
        orbitPoint.z += 6 * rise;
        flightStart.copy(orbitPoint);
        const target = earth.destination(landingDistance);
        flightPath(phases.flight, flightStart, target, orbitPoint);
        earth.updateTrail(landing, flightStart, target, focus);
        orbitPoint.addScaledVector(IMPACT_NORMAL, -(0.65 * phases.absorption));
      }
      const { x, y, z } = orbitPoint;

      const focused = focus * state.weights[n];
      const open = smooth01((focused - 0.12) / 0.85);
      const hoverTarget = browsing && hovered === n && Math.abs(y - cameraY) < (phone ? 10 : 8) ? 1 : 0;
      const damped =
        !runtime.visible || runtime.reduced || runtime.paused || phases.flight > 0
          ? 0
          : MathUtils.damp(state.hoverWeights[n], hoverTarget, hoverTarget ? 7 : 10, dt);
      const hover = Math.abs(damped - hoverTarget) < 0.001 ? hoverTarget : damped;
      state.hoverWeights[n] = hover;
      hoverMoving ||= hover !== hoverTarget;
      meteors[n].update(open, hover, time);
      winter?.setCap(n, open, isLast ? smooth01((landing - 0.04) / 0.3) * (1 - focused) : 0);
      const hoverPad = hoverPads[n] * Number(meteor.userData.hoverAmount);
      const others = focus - focused;

      holder.position.set(
        x + focused * ((phone ? 0 : -1.9) - x),
        y + focused * (cameraY + (phone ? phoneFocusY : 0.05) - y),
        z + others * (-7 - z) + focused * (2 - z),
      );
      const distance = Math.abs(station - n);
      const gallerySize = 0.44 + 0.16 * (1 - smooth01(distance - 1)) + 0.92 * (1 - smooth01(distance));
      const baseSize = isLast ? MathUtils.lerp(gallerySize, 0.48, smooth01(phases.flight)) * (1 - 0.999 * phases.absorption) : gallerySize;
      holder.scale.setScalar(baseSize * (1 - 0.35 * others) + focused * ((phone ? phoneFocusScale : 1.06) - baseSize));
      if (site.holiday) {
        const swing = state.swings[n];
        if (runtime.reduced) swing.x = swing.z = swing.vx = swing.vz = 0;
        else if (!runtime.paused && stepSwing(swing, dt)) hoverMoving = true;
        const free = (1 - focus) * (isLast ? 1 - smooth01(landing / 0.06) : 1);
        const thread = SWING.thread * holder.scale.x;
        holder.rotation.set(swing.x * free, 0, swing.z * free);
        holder.position.x += thread * Math.sin(holder.rotation.z);
        holder.position.z -= thread * Math.sin(holder.rotation.x);
      }
      holder.visible =
        (focus < 0.995 && (isLast ? phases.absorption < 0.999 : rise < 0.995) && Math.abs(y - cameraY) < (phone ? 10 : 8)) || focused > 0.001;

      moons.update(n, holder, closedRadii[n] + hoverPads[n], time, (1 - smooth01(focus / 0.3)) * (1 - smooth01(landing / 0.06)), phone);
      if (constellation.lines.visible) {
        constellation.update(
          n,
          stationWorld,
          holder.position,
          tetherStart[n],
          tetherEnd[n],
          holder.visible ? (0.12 + 0.25 * nearness) * (1 - focus) * (1 - rise) : 0,
          time,
        );
      }

      for (const entry of materialStates[n]) {
        entry.material.color.copy(entry.color);
        entry.material.emissive.copy(entry.emissive);
        const breathing = 0.9 + 0.1 * Math.sin(0.85 * time + 1.7 * n);
        entry.material.emissiveIntensity = entry.intensity * (entry.material.name === "Meteor veins" ? breathing * (0.72 + 0.28 * nearness) : 1);
        if (hover > 0) {
          const pulse = 0.5 + 0.5 * Math.sin(4.6 * time + 0.8 * n);
          if (entry.material.name === "Meteor veins") entry.material.emissiveIntensity += hover * (1.1 + 1.5 * pulse);
          else if (entry.material.name === "Meteor crystal") entry.material.emissiveIntensity += hover * (0.18 + 0.3 * pulse);
        }
        if (isLast && landing > 0 && focused < 1) {
          const heat = smooth01((landing - 0.18) / (0.56 - 0.18)) * (1 - focused);
          entry.material.emissive.lerp(landingGlow, heat);
          entry.material.emissiveIntensity += 0.65 * heat;
        }
      }

      const spin = orbitAngle + rigAngle - 0.85;
      const straighten = isLast ? smooth01(phases.flight) * (1 - focused) : 0;
      meteor.rotation.set(
        interpolateAngle(MathUtils.lerp(0.1 + 0.16 * Math.sin(0.31 * time + n), 0.28, focused) + runtime.rotations[n].x, 0, straighten),
        interpolateAngle(interpolateAngle(spin + time * (0.1 + 0.008 * n), 0.3, focused) + runtime.rotations[n].y, 0, straighten),
        0.09 * Math.sin(0.23 * time + n) * (1 - straighten),
      );
      if (isLast) {
        const amount = smooth01(landing / 0.12) * (1 - focused);
        state.finaleSpin.setFromAxisAngle(IMPACT_NORMAL, runtime.finaleSpin * amount);
        meteor.quaternion.premultiply(state.finaleSpin);
        if (runtime.finaleMeteorButton) {
          const off = !holder.visible || !inFinale || exit > 0.999 || focus > 0.01;
          if (changed(runtime.finaleMeteorButton, "disabled", off)) runtime.finaleMeteorButton.disabled = off;
          setStyle(runtime.finaleMeteorButton, "visibility", off ? "hidden" : "visible");
        }
      }

      const emblemShown = 1 - MathUtils.smoothstep(open, 0.05, 0.3) + MathUtils.smoothstep(open, 0.48, 0.8);
      const presence = (isLast ? MathUtils.lerp(phases.emblem, 1, focused) : 1) * emblemShown;
      showBadge[n]?.(presence, open);
      if (holder.visible && holder.scale.x > 0.01 && presence > 0.001) placeBadge[n]?.(camera, open, meteors[n].innerRadius, meteor, hoverPad);

      // Screen-space anchor for the HTML label under this meteor.
      if (holder.visible && !inFinale && focus < 0.04) {
        const reach = (closedRadii[n] + hoverPads[n]) * holder.scale.x;
        const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
        for (const sx of [-1, 1]) {
          for (const sy of [-1, 1]) {
            for (const sz of [-1, 1]) {
              scratch.projected.copy(holder.position).addScaledVector(scratch.corner.set(sx, sy, sz), reach).project(camera);
              const px = (0.5 * scratch.projected.x + 0.5) * size.width;
              const py = (0.5 - 0.5 * scratch.projected.y) * size.height;
              box.left = Math.min(box.left, px);
              box.right = Math.max(box.right, px);
              box.top = Math.min(box.top, py);
              box.bottom = Math.max(box.bottom, py);
            }
          }
        }
        scratch.projected.copy(holder.position).project(camera);
        const onScreen = box.right >= 0 && box.left <= size.width && box.bottom >= 0 && box.top <= size.height;
        if (scratch.projected.z > -1 && scratch.projected.z < 1 && onScreen) {
          // The box allows for hover and depth; the body on screen is smaller.
          const disc = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2, radius: (box.bottom - box.top) * 0.42 };
          anchors.push({ id: n, x: (box.left + box.right) / 2, y: box.bottom + 8, priority: nearness, disc });
        }
      }
    });
    moons.flush();

    const placed = layoutLabels(anchors, size.width, size.height, phone, site.holiday, state.dock, gallery < 0.045 ? state.introBox : gallery > 0.065 ? state.chapterBox : null);
    runtime.labels.forEach((label, i) => {
      if (!label) return;
      const spot = placed.find((p) => p.id === i);
      const shown = spot && spot.y < size.height - (phone ? 144 : 70);
      const lit = state.hoverWeights[i] > 0.05;
      if (changed(label, "lit", lit)) label.classList.toggle("is-hovered", lit);
      setStyle(label, "visibility", shown ? "visible" : "hidden");
      setStyle(label, "opacity", shown ? "1" : "0");
      if (changed(label, "tabIndex", shown ? 0 : -1)) label.tabIndex = shown ? 0 : -1;
      if (spot) setStyle(label, "transform", `translate3d(${Math.round(spot.x)}px,${Math.round(spot.y)}px,0)`);
    });
    if (constellation.lines.visible) constellation.commit();

    if (runtime.intro) {
      const opacity = (1 - MathUtils.smoothstep(gallery, 0.012, 0.052)) * (1 - focus);
      setStyle(runtime.intro, "opacity", fixed(opacity));
      setStyle(runtime.intro, "transform", `translateY(${fixed(-70 * gallery, 1)}px)`);
      setStyle(runtime.intro, "visibility", opacity > 0.02 ? "visible" : "hidden");
    }
    if (runtime.current) {
      const opacity = MathUtils.smoothstep(gallery, 0.06, 0.1) * (1 - focus) * (1 - rise);
      setStyle(runtime.current, "opacity", fixed(opacity));
      setStyle(runtime.current, "visibility", opacity > 0.02 ? "visible" : "hidden");
    }
    if (runtime.finale) {
      const opacity = smooth01((landing - 0.54) / 0.3) * (1 - focus);
      setStyle(runtime.finale, "opacity", fixed(opacity));
      setStyle(runtime.finale, "visibility", opacity > 0.02 && exit < 0.999 ? "visible" : "hidden");
      setStyle(runtime.finale, "transform", `translateY(${fixed((1 - opacity) * 16, 1)}px)`);
    }

    if (runtime.visible && !runtime.reduced && !runtime.paused) {
      if (site.holiday) {
        const { tier } = state;
        if (stepTier(tier, rawDelta)) winter.setDetail(tier.steps[tier.at]);
        // Compared every frame, as a canvas resize puts the default back.
        if (tier.at > Math.max(0, tier.start) && gl.getPixelRatio() !== tier.steps[tier.at]) setDpr(tier.steps[tier.at]);
      }
      const sample = site.holiday ? IDLE_SAMPLE : sampleQuality(state.qualityWindow, rawDelta, state.touch ? QUALITY_TOUCH : QUALITY_DESKTOP);
      if (sample.window) state.qualityWindow = sample.window;
      if (sample.lower) {
        state.quality = 1;
        setDpr(1);
      }
    }

    if (state.pointerInside && runtime.visible && !runtime.gesture && runtime.selected < 0 && !inFinale) {
      holders.forEach((holder) => holder.updateMatrixWorld(true));
      events.update?.();
    }

    const settling = Math.abs(runtime.progress - runtime.smoothProgress) > 1e-4 || Math.abs(focus - state.lastFocus) > 1e-4;
    state.lastFocus = focus;
    if (
      runtime.visible &&
      (weightsMoving ||
        hoverMoving ||
        settling ||
        (!runtime.reduced && (state.burst.age < 2.5 || state.effectTime - state.earthAt < 1.7)) ||
        (!runtime.reduced && Math.abs(state.pointer.x - runtime.pointer.x) + Math.abs(state.pointer.y - runtime.pointer.y) > 0.002) ||
        (!runtime.reduced && !runtime.paused && runtime.phase !== "reading" && landing < 0.999 && exit < 1))
    ) {
      invalidate();
    }
  });

  // Draws after everything above has moved, and only when there is something to
  // see (a positive priority hands rendering over to us).
  useFrame(() => {
    if (!state.shadersReady || !runtime.visible) return;
    winter?.paint(gl, size.width, size.height);
    gl.render(scene, camera);
    state.drawn = true;
  }, 1);

  // ---------------------------------------------------------- interaction

  const applyDrag = (event) => {
    const gesture = runtime.gesture;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    moveGesture(gesture, event.clientX, event.clientY, performance.now());
    if (!gesture.allowManipulation || gesture.mode === "pending") return;
    runtime.phase = "dragging";
    gl.domElement.style.cursor = "grabbing";
    const moved = Math.hypot(event.clientX - (gesture.soundX ?? event.clientX), event.clientY - (gesture.soundY ?? event.clientY));
    if (gesture.soundX === undefined || moved > 46) {
      gesture.soundX = event.clientX;
      gesture.soundY = event.clientY;
      if (moved) sound.sleighBells(1, (event.clientX / size.width) * 2 - 1);
    }
    if (gesture.target === "rig") {
      runtime.rotations[RIG].y = orbitTransform(gesture, event.clientX, event.clientY, size.height);
    } else if (gesture.target === "object") {
      const next = meteorGestureTransform(gesture, event.clientX, event.clientY, size.height);
      runtime.orbitOffsets[gesture.index] = next.angle;
      runtime.rotations[gesture.index].x = next.x;
      runtime.rotations[gesture.index].y = next.y;
    } else if (gesture.target === "meteor") {
      runtime.finaleSpin = orbitTransform(gesture, event.clientX, event.clientY, size.height);
    } else {
      Object.assign(runtime.earthRotation, gestureTransform(gesture, event.clientX, event.clientY, size.height));
    }
    invalidate();
  };

  const pointerDown = (event, index) => {
    if (runtime.selected !== -1 || runtime.gesture || event.button !== 0) return;
    if (index < COUNT && !holders[index].visible) return;
    if (index === EARTH && (!earth.root.visible || !runtime.inFinale)) return;
    if (runtime.inFinale && index !== LAST && index !== EARTH) return;
    event.stopPropagation();
    runtime.hover = runtime.hoverLabel = -1;
    runtime.backgroundPress = null;
    const target = dragTarget(index, runtime.inFinale, COUNT);
    const rotation = target === "earth" ? runtime.earthRotation : runtime.rotations[index < COUNT ? index : RIG];
    const allowManipulation = event.pointerType !== "touch" || exploreTouch;
    runtime.gesture = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      startedAt: performance.now(),
      dragged: false,
      index,
      target,
      originX: rotation.x,
      originY: rotation.y,
      originAngle: target === "meteor" ? runtime.finaleSpin : target === "object" ? runtime.orbitOffsets[index] : runtime.rotations[RIG].y,
      rotationStartX: event.clientX,
      rotationStartY: event.clientY,
      allowManipulation,
      mode: "pending",
    };
    if (allowManipulation) {
      const element = event.target;
      element.setPointerCapture(event.pointerId);
      state.capture = { id: event.pointerId, target: element };
    }
    invalidate();
  };

  const pointerMove = (event) => {
    if (runtime.gesture && runtime.gesture.pointerId === event.pointerId) {
      event.stopPropagation();
      applyDrag(event);
    }
  };

  const pointerUp = (event) => {
    const gesture = runtime.gesture;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    event.stopPropagation();
    applyDrag(event);
    const activate = canActivate(gesture, performance.now());
    runtime.backgroundPress = null;
    runtime.cancelGesture();
    if (activate && gesture.target === "earth") {
      earth.setTouchPoint(event.point);
      runtime.earthPulse++;
      sound.gong();
    } else if (activate && gesture.index < COUNT) {
      if (runtime.inFinale) runtime.finaleMeteorButton?.focus({ preventScroll: true });
      onSelect(gesture.index);
    }
    invalidate();
  };

  return (
    <>
      <ambientLight intensity={0.12} />
      <directionalLight position={[-3, 5, 4]} intensity={2.2} color="#f3eee4" />
      <directionalLight position={[4, 1, -3]} intensity={2.5} color="#a0b4df" />
      <directionalLight position={[-4, -2, 1]} intensity={1.2} color="#a9d2dc" />
      <primitive
        object={rig}
        onPointerDown={(event) => pointerDown(event, RIG)}
        onPointerMove={pointerMove}
        onPointerUp={(event) => pointerUp(event, RIG)}
        onPointerOver={() => {
          if (!runtime.gesture && !runtime.inFinale) gl.domElement.style.cursor = "grab";
        }}
        onPointerOut={() => {
          if (!runtime.gesture) gl.domElement.style.cursor = "auto";
        }}
      />
      {meteorRoots.map((meteor, n) => (
        <primitive
          key={projects[n].id}
          object={holders[n]}
          onPointerDown={(event) => pointerDown(event, n)}
          onPointerMove={(event) => {
            if (event.pointerType !== "touch" && event.buttons === 0 && runtime.selected < 0 && !runtime.gesture && !runtime.inFinale && holders[n].visible) {
              event.stopPropagation();
              state.pointerInside = true;
              if (runtime.hover !== n) {
                runtime.hover = n;
                invalidate();
              }
              gl.domElement.style.cursor = "grab";
            }
            pointerMove(event);
          }}
          onPointerUp={(event) => pointerUp(event, n)}
          onPointerOver={(event) => {
            if (event.pointerType === "touch" || event.buttons !== 0 || runtime.selected !== -1 || runtime.gesture || runtime.inFinale || !holders[n].visible) return;
            event.stopPropagation();
            gl.domElement.style.cursor = "grab";
            state.pointerInside = true;
            runtime.hover = n;
            invalidate();
          }}
          onPointerOut={() => {
            if (runtime.hover === n) {
              runtime.hover = -1;
              if (!runtime.gesture) gl.domElement.style.cursor = "auto";
              invalidate();
            }
          }}
        >
          <primitive object={meteor} />
          <mesh visible={false}>
            <sphereGeometry args={[closedRadii[n] + hoverPads[n] + 0.04, 16, 12]} />
            <meshBasicMaterial />
          </mesh>
        </primitive>
      ))}
      <primitive object={constellation.lines} />
      <primitive object={moons.root} />
      <primitive
        object={earth.root}
        onPointerDown={(event) => pointerDown(event, EARTH)}
        onPointerMove={pointerMove}
        onPointerUp={(event) => pointerUp(event, EARTH)}
        onPointerOver={(event) => {
          if (earth.root.visible && runtime.selected < 0 && !runtime.gesture) {
            event.stopPropagation();
            gl.domElement.style.cursor = "grab";
          }
        }}
        onPointerOut={() => {
          if (!runtime.gesture) gl.domElement.style.cursor = "auto";
        }}
      />
      <primitive object={earth.trail} />
      <primitive object={space.root} />
      {winter && <primitive object={winter.root} />}
      <Asteroids runtime={runtime} />
    </>
  );
}
