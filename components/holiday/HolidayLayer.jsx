"use client";

// Site-wide holiday layer: the snow canvas, the string of lights along the top
// edge, and the listeners that give every link and button a sound.
import { useEffect, useRef, useState } from "react";
import { BULB_SCALE } from "@/lib/holiday/carols";
import { snow, SnowField } from "@/lib/holiday/snow";
import { sound } from "@/lib/holiday/sound";

const BULBS = BULB_SCALE.length;
const SWAGS = 6; // wire droops between this many hooks
const bulbX = (index) => ((index + 0.5) / BULBS) * 100;
const droop = (x) => {
  const t = ((x / 100) * SWAGS) % 1;
  return 5 + 17 * 4 * t * (1 - t);
};
const WIRE = `M0 5 ${Array.from({ length: SWAGS }, (_, i) => `Q${((i + 0.5) / SWAGS) * 1000} 39 ${((i + 1) / SWAGS) * 1000} 5`).join(" ")}`;

/** Playable string of lights: brush the bulbs to ring them. */
function LightString() {
  const stringRef = useRef(null);
  const bulbsRef = useRef([]);

  useEffect(() => {
    const bulbs = bulbsRef.current;
    const timers = new Map();
    const ring = (index, direction = 1) => {
      const bulb = bulbs[index];
      if (!bulb) return;
      bulb.style.setProperty("--swing", `${direction * 26}deg`);
      bulb.classList.remove("is-ringing");
      void bulb.offsetWidth; // restart the CSS animation
      bulb.classList.add("is-ringing");
      clearTimeout(timers.get(index));
      timers.set(index, setTimeout(() => bulb.classList.remove("is-ringing"), 1300));
    };

    let lastX = null;
    const onMove = (event) => {
      if (event.clientY > 46 || event.target.closest?.("dialog")) {
        lastX = null;
        return;
      }
      // Ring everything between the last two pointer positions, like a harp.
      const from = lastX ?? event.clientX;
      const to = event.clientX;
      lastX = to;
      const width = stringRef.current.clientWidth;
      for (let i = 0; i < BULBS; i++) {
        const x = (bulbX(i) / 100) * width;
        if (x < Math.min(from, to) - 9 || x > Math.max(from, to) + 9) continue;
        if (bulbs[i]?.classList.contains("is-ringing") && Math.abs(to - from) < 2) continue;
        ring(i, to >= from ? 1 : -1);
        sound.bulb(BULB_SCALE[i], (x / width) * 2 - 1);
      }
    };
    const onLift = (event) => {
      if (event.pointerType === "touch") lastX = null;
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onMove, { passive: true }); // a tap rings one too
    window.addEventListener("pointerup", onLift, { passive: true });

    // The music box lights the bulb closest in pitch.
    const offNote = sound.onNote((note) => {
      let best = 0;
      BULB_SCALE.forEach((pitch, i) => {
        if (Math.abs(pitch - note) < Math.abs(BULB_SCALE[best] - note)) best = i;
      });
      ring(best, Math.random() < 0.5 ? -1 : 1);
    });
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onMove);
      window.removeEventListener("pointerup", onLift);
      offNote();
      timers.forEach(clearTimeout);
    };
  }, []);

  return (
    <div className="light-string" ref={stringRef} aria-hidden="true">
      <svg viewBox="0 0 1000 44" preserveAspectRatio="none">
        <path d={WIRE} vectorEffect="non-scaling-stroke" />
      </svg>
      {BULB_SCALE.map((note, index) => (
        <span
          key={note}
          ref={(element) => {
            bulbsRef.current[index] = element;
          }}
          className={`bulb bulb-${index % 5}`}
          style={{ left: `${bulbX(index).toFixed(3)}%`, top: `${droop(bulbX(index)).toFixed(2)}px`, "--delay": `${((index * 0.37) % 2.6).toFixed(2)}s` }}
        >
          <i />
        </span>
      ))}
    </div>
  );
}

/** Reveals section content as it scrolls in. Nothing is hidden without JS. */
function useReveals() {
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const targets = document.querySelectorAll(
      ".section-heading > *, .project-row, .studio-introduction > *, .studio-disciplines > div, .about-layout > *, .approach-step, .contact-invitation > *, .contact-email, .tree-copy > *, .case-chapter",
    );
    const observer = new IntersectionObserver(
      (entries) => {
        entries
          .filter((entry) => entry.isIntersecting)
          .forEach((entry, order) => {
            entry.target.style.setProperty("--reveal-delay", `${order * 70}ms`);
            entry.target.classList.add("is-revealed");
            observer.unobserve(entry.target);
          });
      },
      { rootMargin: "0px 0px -8% 0px" },
    );
    targets.forEach((target) => {
      // Leave whatever is already on screen alone.
      if (target.getBoundingClientRect().top < innerHeight) return;
      target.classList.add("will-reveal");
      observer.observe(target);
    });
    return () => {
      observer.disconnect();
      targets.forEach((target) => target.classList.remove("will-reveal", "is-revealed"));
    };
  }, []);
}

export function HolidayLayer() {
  const canvasRef = useRef(null);
  const sleighRef = useRef(null);
  const fieldRef = useRef(null);
  const [animated, setAnimated] = useState(false);
  useReveals();

  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setAnimated(!query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!animated || !canvasRef.current) return;
    const field = new SnowField(canvasRef.current);
    fieldRef.current = field;
    field.onSleigh = (box) => {
      const target = sleighRef.current;
      if (!target) return;
      const visibility = box ? "visible" : "hidden";
      if (target.style.visibility !== visibility) {
        target.style.visibility = visibility;
        if (box) {
          target.style.width = `${box.width}px`; // constant for a flight
          target.style.height = `${box.height}px`;
        }
      }
      if (!box) return;
      target.style.transform = `translate3d(${box.x}px,${box.y}px,0)`;
    };
    return () => {
      field.dispose();
      fieldRef.current = null;
    };
  }, [animated]);

  // Audio unlock, wind from scroll speed, and sounds for links and buttons.
  useEffect(() => {
    sound.restore();
    const gestures = ["pointerdown", "pointerup", "click", "keydown"];
    const release = () => gestures.forEach((name) => window.removeEventListener(name, unlock, true));
    const unlock = async (event) => {
      // The sound buttons decide for themselves; starting the music here would
      // make the same click stop it again.
      const ownControl = !!event.target.closest?.(".holiday-sound");
      if (!(await sound.unlock())) return;
      release();
      if (!ownControl) sound.autoplay();
    };
    gestures.forEach((name) => window.addEventListener(name, unlock, true));

    // Music by default: right away where the browser allows sound without a
    // click, otherwise with the first click, tap or key above. It waits for the
    // loading curtain, because building the scene would make it stutter.
    let opening = 0;
    const openMusic = () => {
      if (document.hidden || document.querySelector(".site-loader:not(.is-opening)")) {
        opening = setTimeout(openMusic, 400);
        return;
      }
      sound.prime().then(() => sound.autoplay());
    };
    opening = setTimeout(openMusic, 400);

    let last = window.scrollY;
    const wind = setInterval(() => {
      if (document.hidden) return;
      const speed = Math.abs(window.scrollY - last) / 60;
      last = window.scrollY;
      sound.wind(speed / 4.5);
    }, 60);

    const CONTROL = "a, button";
    const onOver = (event) => {
      if (event.pointerType === "touch") return;
      const control = event.target.closest?.(CONTROL);
      if (!control || control.contains(event.relatedTarget)) return;
      if (control.matches(".project-row")) {
        sound.hover((event.clientX / innerWidth) * 2 - 1);
      } else if (!control.matches(".object-label, .sleigh-target, .detail-art-interaction")) {
        sound.tick();
      }
    };
    const onClick = (event) => {
      const control = event.target.closest?.(CONTROL);
      if (!control || control.matches(".sleigh-target")) return;
      fieldRef.current?.shed(control); // a press shakes its snow loose
      if (control.matches(".tree-hold, .flake-button, .santa-hat")) return;
      sound.tap();
      if (event.detail > 0) snow.glints(event.clientX, event.clientY, 7);
    };
    const onVisibility = () => (document.hidden ? sound.suspend() : sound.resume());
    document.addEventListener("pointerover", onOver, { passive: true });
    document.addEventListener("click", onClick, true);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      release();
      clearTimeout(opening);
      clearInterval(wind);
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return (
    <>
      <LightString />
      {animated && <canvas ref={canvasRef} className="snow-canvas" aria-hidden="true" />}
      {/* Pointer-only surprise: tap the sleigh and it drops its presents and loops the loop. */}
      <button
        ref={sleighRef}
        className="sleigh-target"
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={(event) => {
          fieldRef.current?.catchSleigh(event.clientX, event.clientY);
          sound.sleighBells(1.4, 0, 6);
          sound.crystal();
        }}
      />
    </>
  );
}
