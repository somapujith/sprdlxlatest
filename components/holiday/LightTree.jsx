"use client";

import dynamic from "next/dynamic";
import { Component, useCallback, useEffect, useRef, useState } from "react";
import { projects } from "@/data/projects";
import { snow } from "@/lib/holiday/snow";
import { sound } from "@/lib/holiday/sound";

const TreeScene = dynamic(() => import("./TreeScene"), { ssr: false });

const pad = (value) => String(value).padStart(2, "0");

const isChristmas = (date) => date.getMonth() === 11 && date.getDate() === 25;

/** The next thing worth counting down to, in the visitor's own time zone. */
function occasion(now) {
  const year = now.getFullYear();
  const christmas = new Date(year, 11, 25);
  if (isChristmas(now)) return { label: "It’s Christmas. Merry one.", target: null };
  if (now < christmas) return { label: "until Christmas", target: christmas };
  return { label: `until ${year + 1}`, target: new Date(year + 1, 0, 1) };
}

/** Ticks every second; `onChristmas` fires if midnight strikes while open. */
function Countdown({ onChristmas }) {
  const [now, setNow] = useState(null);
  useEffect(() => {
    let wasChristmas = isChristmas(new Date());
    const update = () => {
      const date = new Date();
      if (isChristmas(date) && !wasChristmas) onChristmas();
      wasChristmas = isChristmas(date);
      setNow(date);
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [onChristmas]);
  if (!now) return <p className="tree-countdown" />;
  const { label, target } = occasion(now);
  if (!target) return <p className="tree-countdown">{label}</p>;
  const seconds = Math.max(0, Math.floor((target - now) / 1000));
  const days = Math.floor(seconds / 86400);
  return (
    <p className="tree-countdown" role="timer" aria-live="off">
      <span className="tree-clock">
        {days > 0 && `${days}d `}
        {pad(Math.floor(seconds / 3600) % 24)}:{pad(Math.floor(seconds / 60) % 60)}:{pad(seconds % 60)}
      </span>{" "}
      {label}
    </p>
  );
}

class TreeBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onFail();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Set piece after the portfolio: press and hold to light the tree. */
export function LightTree() {
  const sectionRef = useRef(null);
  const buttonRef = useRef(null);
  const [control] = useState(() => ({ holding: false, reset: false, launch: false, ignite: false, gift: -1 }));
  const [near, setNear] = useState(false); // load the scene
  const [active, setActive] = useState(false); // render it
  const [covered, setCovered] = useState(false); // a venture is open on top
  const [lit, setLit] = useState(false);
  const [charging, setCharging] = useState(false);
  const [failed, setFailed] = useState(false); // no WebGL: gifts only
  const [reduced, setReduced] = useState(false);
  const [gift, setGift] = useState(-1);

  useEffect(() => {
    setReduced(matchMedia("(prefers-reduced-motion: reduce)").matches);
    const load = new IntersectionObserver(([entry]) => entry.isIntersecting && setNear(true), { rootMargin: "200% 0px" });
    const show = new IntersectionObserver(([entry]) => {
      setActive(entry.isIntersecting);
      if (!entry.isIntersecting) {
        control.holding = false;
        sound.chargeEnd();
      }
    });
    load.observe(sectionRef.current);
    show.observe(sectionRef.current);
    const release = () => {
      control.holding = false;
    };
    const events = ["pointerup", "pointercancel", "blur"];
    events.forEach((name) => window.addEventListener(name, release));
    return () => {
      load.disconnect();
      show.disconnect();
      events.forEach((name) => window.removeEventListener(name, release));
    };
  }, [control]);

  // The venture dialog lives in the URL (see useProjectUrl); rest underneath it.
  useEffect(() => {
    const sync = () => setCovered(new URLSearchParams(window.location.search).has("project"));
    sync();
    const events = ["popstate", "studio:navigate"];
    events.forEach((name) => window.addEventListener(name, sync));
    return () => events.forEach((name) => window.removeEventListener(name, sync));
  }, []);

  // The section warms and the button fills straight from the scene's power.
  const onPower = useCallback((power) => {
    sectionRef.current?.style.setProperty("--power", power.toFixed(2));
    setCharging(power > 0.02 && power < 1);
  }, []);
  const onLit = useCallback((value) => {
    setLit(value);
    const rect = sectionRef.current?.getBoundingClientRect();
    if (value && rect) snow.burst(rect.left + rect.width * (rect.width < 820 ? 0.5 : 0.7), rect.top + rect.height * 0.3, { count: 90, power: 1.7 });
  }, []);
  // Reuse the portfolio row so opening from here behaves exactly like opening there.
  // The delay lets the lid fly off first.
  const openTimer = useRef(0);
  useEffect(() => () => clearTimeout(openTimer.current), []);
  const openGift = useCallback((index, delay) => {
    sound.crystal();
    clearTimeout(openTimer.current);
    openTimer.current = setTimeout(() => document.querySelector(`.project-row[data-project="${projects[index].id}"]`)?.click(), delay);
  }, []);
  const onChristmas = useCallback(() => {
    control.ignite = true;
    control.launch = true;
  }, [control]);
  const onFail = useCallback(() => setFailed(true), []);

  const press = () => {
    if (lit) control.launch = true;
    control.holding = true;
  };
  const release = () => {
    control.holding = false;
  };

  return (
    <section id="tree" className={`tree-section${lit ? " is-lit" : charging ? " is-charging" : ""}`} aria-labelledby="tree-heading" ref={sectionRef}>
      <div className="tree-canvas" aria-hidden="true" onContextMenu={(event) => event.preventDefault()}>
        {near && (
          <TreeBoundary onFail={onFail}>
            <TreeScene active={active && !covered} control={control} reduced={reduced} onPower={onPower} onLit={onLit} onGiftHover={setGift} onGiftOpen={openGift} />
          </TreeBoundary>
        )}
      </div>
      <div className="tree-copy">
        <p className="eyebrow">THE SPRDLX TREE</p>
        <h2 id="tree-heading">
          {lit ? (
            <>
              There it is.
              <br />
              <span>Now decorate it.</span>
            </>
          ) : (
            <>
              Every company
              <br />
              <span>starts in the dark.</span>
            </>
          )}
        </h2>
        <p className="tree-text">
          {failed
            ? "There is a gift for every venture below. Pick one to open it."
            : lit
              ? `Tap the tree to hang an ornament, drag to spin it${reduced ? "" : ", tap the sky for a firework"}. Under it, one gift for every venture.`
              : "Hold the button, or the tree itself. The lights climb for as long as you do."}
        </p>
        <div className="tree-actions" hidden={failed}>
          <button
            ref={buttonRef}
            type="button"
            className="tree-hold"
            onPointerDown={(event) => event.button === 0 && press()}
            onKeyDown={(event) => {
              if (event.key !== " " && event.key !== "Enter") return;
              event.preventDefault(); // holding is the action, not the click after it
              if (!event.repeat) press();
            }}
            onKeyUp={(event) => {
              if (event.key === " ") event.preventDefault();
              release();
            }}
            onBlur={release}
            onClick={(event) => {
              // Only assistive tech clicks without a pointer or a key: no hold needed.
              if (event.detail === 0) control[lit ? "launch" : "ignite"] = true;
            }}
            onContextMenu={(event) => event.preventDefault()}
          >
            <span>{lit ? (reduced ? "Hang an ornament" : "More fireworks") : charging ? "Keep holding" : "Hold to light it"}</span>
          </button>
          {lit && (
            <button
              type="button"
              className="tree-reset"
              onClick={() => {
                control.reset = true;
                setLit(false);
                sound.switch(false, -0.4);
                buttonRef.current?.focus({ preventScroll: true }); // this button is about to go
              }}
            >
              Lights out
            </button>
          )}
        </div>
        <Countdown onChristmas={onChristmas} />
      </div>
      <ul className="gift-tags" aria-label="Gifts under the tree">
        {projects.map((project, index) => (
          <li key={project.id}>
            <a
              href={`/work/${project.id}/`}
              data-project={project.id}
              className={gift === index ? "is-active" : undefined}
              style={{ "--project-accent": project.accent }}
              onPointerEnter={() => {
                control.gift = index;
              }}
              onPointerLeave={() => {
                control.gift = -1;
              }}
              onFocus={() => {
                control.gift = index;
              }}
              onBlur={() => {
                control.gift = -1;
              }}
            >
              {project.title}
            </a>
          </li>
        ))}
      </ul>
      <p className="sr-only" role="status">
        {lit ? "The tree is lit." : ""}
      </p>
    </section>
  );
}
