"use client";

import { useEffect, useRef, useState } from "react";
import { mulberry32 } from "@/lib/scene/timeline";
import { snow } from "@/lib/holiday/snow";
import { sound } from "@/lib/holiday/sound";

const point = (value) => value.toFixed(1);

/** One arm of a crystal, pointing up from the centre. Rotated six times. */
function growArm(seed) {
  const random = mulberry32(seed);
  const length = 150 + random() * 38;
  // [path, stroke width]: a sturdy spine, finer branches, hairline twigs.
  const paths = [[`M0 0V${point(-length)}`, 3.6]];
  const steps = 4 + Math.floor(random() * 4);
  const angle = Math.PI / 3; // ice branches at 60°
  const profile = 0.6 + random() * 0.8;
  for (let i = 1; i <= steps; i++) {
    const t = i / (steps + 0.6);
    const y = -length * (0.14 + 0.82 * t);
    const reach = (14 + 62 * Math.sin(Math.PI * t ** profile) * (0.45 + 0.65 * random())) * (1 - 0.22 * t);
    const twigs = reach > 34 ? 1 + Math.floor(random() * 3) : 0;
    for (const side of [-1, 1]) {
      const dx = side * Math.sin(angle);
      const dy = -Math.cos(angle);
      paths.push([`M0 ${point(y)}l${point(dx * reach)} ${point(dy * reach)}`, 2.6]);
      for (let k = 1; k <= twigs; k++) {
        const at = k / (twigs + 0.7);
        const twig = reach * 0.34 * (1.15 - at);
        const x = dx * reach * at;
        const top = y + dy * reach * at;
        paths.push([`M${point(x)} ${point(top)}v${point(-twig)}`, 1.7]);
        paths.push([`M${point(x)} ${point(top)}l${point(dx * twig)} ${point(-dy * twig * 0.9)}`, 1.7]);
      }
    }
  }
  const hexagon = (radius) =>
    `M${Array.from({ length: 2 }, (_, i) => {
      const a = -Math.PI / 2 + (i - 0.5) * (Math.PI / 3);
      return `${point(Math.cos(a) * radius)} ${point(Math.sin(a) * radius)}`;
    }).join("L")}`;
  const plate = 38 + random() * 26;
  paths.push([hexagon(16 + random() * 14), 1.8], [hexagon(plate), 2.6], [hexagon(plate + 7), 1.1]);
  if (random() > 0.4) paths.push([`M0 ${point(-length)}m-7 0l7 -12l7 12l-7 12z`, 1.8]);
  return paths;
}

/** A one-off ice crystal. Every press grows a different one. */
export function Snowflake() {
  const [seed, setSeed] = useState(1225);
  const buttonRef = useRef(null);
  const paths = growArm(seed);

  // The slow turn stops while the section is off screen.
  useEffect(() => {
    const button = buttonRef.current;
    const observer = new IntersectionObserver(([entry]) => button.classList.toggle("is-asleep", !entry.isIntersecting));
    observer.observe(button.closest("section") ?? button);
    return () => observer.disconnect();
  }, []);

  return (
    <button
      ref={buttonRef}
      type="button"
      className="flake-button"
      aria-label="Grow a new snowflake"
      onClick={(event) => {
        setSeed((seed * 48271 + 11) % 2147483647);
        sound.crystal();
        const rect = event.currentTarget.getBoundingClientRect();
        snow.burst(rect.left + rect.width / 2, rect.top + rect.height / 2, { count: 34, power: 1.15 });
      }}
    >
      <svg key={seed} viewBox="-205 -205 410 410" fill="none" aria-hidden="true">
        {Array.from({ length: 6 }, (_, arm) => (
          <g key={arm} transform={`rotate(${arm * 60})`}>
            {paths.map(([d, width], i) => (
              <path key={i} d={d} pathLength="1" strokeWidth={width} style={{ "--grow": `${((i / paths.length) * 0.9).toFixed(3)}s` }} />
            ))}
          </g>
        ))}
      </svg>
      <span className="flake-hint">No two alike. Tap to grow another.</span>
    </button>
  );
}
