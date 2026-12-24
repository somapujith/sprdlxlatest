"use client";

// The curtain over the home page while the 3D scene builds: a glass ornament
// that fills with light, then opens onto the finished page. It is part of the
// server-rendered HTML, so it is there from the first paint, and everything
// that moves before the scene is ready animates only transform and opacity:
// building the scene blocks the main thread, and those keep running anyway.
import { useEffect, useRef, useState } from "react";
import { site } from "@/data/site";

const CAPTIONS = site.holiday
  ? ["Blowing the glass", "Hanging the ornaments", "Painting the northern lights", "Switching on the lights"]
  : ["Clearing the sky", "Gathering the meteors", "Setting the orbits", "Lighting the way"];

const GIVE_UP = 9000; // open anyway; the scene can finish behind the page
const FILL = 320; // the last of the light rising, before the ball opens
const OPEN = 1250; // matches the loader-iris animation

/** Resolves once two frames in a row arrive on time, or after `limit` ms. */
function smoothFrames(limit, done) {
  const start = performance.now();
  let last = start;
  let good = 0;
  let frame = requestAnimationFrame(function check(now) {
    good = now - last < 40 ? good + 1 : 0;
    last = now;
    if (good >= 2 || now - start > limit) done();
    else frame = requestAnimationFrame(check);
  });
  return () => cancelAnimationFrame(frame);
}

/**
 * @param stage  how many loading steps are done, 0..3
 * @param ready  the scene is drawn (or will not be): open the curtain
 * @param skip   the visitor landed further down the page: don't make them wait
 */
export function SceneLoader({ stage, ready, skip }) {
  const [phase, setPhase] = useState("loading"); // loading | full | opening | gone
  const rootRef = useRef(null);

  useEffect(() => {
    if (skip) setPhase("gone");
    if (skip || phase !== "loading") return;
    if (ready) return smoothFrames(700, () => setPhase("full"));
    const timer = setTimeout(() => setPhase("full"), GIVE_UP);
    return () => clearTimeout(timer);
  }, [phase, ready, skip]);

  useEffect(() => {
    if (phase !== "full" && phase !== "opening") return;
    // Keeps the glass on the rim of the opening, which ends 85vmax wide.
    const ball = rootRef.current.querySelector(".loader-ball").offsetWidth;
    rootRef.current.style.setProperty("--grow", ((0.85 * Math.max(innerWidth, innerHeight)) / (ball / 2)).toFixed(2));
    const timer = setTimeout(() => setPhase(phase === "full" ? "opening" : "gone"), phase === "full" ? FILL : OPEN);
    return () => clearTimeout(timer);
  }, [phase]);

  // Hold the page still behind the curtain. Set from here rather than in the
  // stylesheet, so the page still scrolls if this script never runs.
  const covering = phase === "loading" || phase === "full";
  useEffect(() => {
    if (!covering) return;
    const root = document.documentElement;
    root.classList.add("is-curtained");
    // Keyboard visitors shouldn't be moving focus around behind it.
    const onKey = (event) => {
      if (event.key === "Tab" || event.key === "Escape") setPhase("opening");
    };
    window.addEventListener("keydown", onKey);
    return () => {
      root.classList.remove("is-curtained");
      window.removeEventListener("keydown", onKey);
    };
  }, [covering]);

  if (phase === "gone") return null;
  const step = phase === "loading" ? Math.min(stage, CAPTIONS.length - 1) : CAPTIONS.length - 1;

  return (
    <div className={`site-loader is-${phase}`} ref={rootRef}>
      <noscript>
        <style>{".site-loader{display:none}"}</style>
      </noscript>
      <p className="sr-only" role="status">
        Loading {site.name}
      </p>
      <div className="loader-night" aria-hidden="true">
        <i className="loader-snow" />
        <i className="loader-snow is-near" />
      </div>
      <div className="loader-hang" aria-hidden="true">
        {site.holiday && <i className="loader-thread" />}
        <div className="loader-ball">
          <div className="loader-inside">
            <div className="loader-rise">
              <div className="loader-light">
                <svg viewBox="0 0 400 24" preserveAspectRatio="none">
                  <path d="M0 24V12Q25 0 50 12T100 12T150 12T200 12T250 12T300 12T350 12T400 12V24Z" />
                </svg>
              </div>
            </div>
            <i className="loader-flurry" />
            <i className="loader-flurry is-back" />
            <img src={site.logo} alt="" width={873} height={774} fetchPriority="high" decoding="async" />
          </div>
          <i className="loader-glass" />
          {site.holiday && <i className="loader-cap" />}
        </div>
      </div>
      <div className="loader-note" aria-hidden="true">
        <span className="loader-bulbs">
          {CAPTIONS.map((caption, index) => (
            <i key={caption} className={index <= step ? "is-lit" : undefined} />
          ))}
        </span>
        <span key={step} className="loader-caption">
          {CAPTIONS[step]}
        </span>
      </div>
      <button className="loader-skip" type="button" onClick={() => setPhase("opening")}>
        Skip
      </button>
    </div>
  );
}
