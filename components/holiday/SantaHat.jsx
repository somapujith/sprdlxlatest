"use client";

import { useEffect, useRef, useState } from "react";
import { snow } from "@/lib/holiday/snow";
import { sound } from "@/lib/holiday/sound";

const AWAY = 4200; // how long the logo goes bareheaded
const LAUGH = [130, 480, 830]; // when each "ho" lands in the recording; see .hat-laugh too
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A tossed hat: up, over and off the bottom of the screen, tumbling. */
function toss(drop) {
  const seconds = 1.7;
  const lift = 620 + Math.random() * 120;
  const pull = (2 * (drop + lift * seconds)) / seconds ** 2;
  const drift = Math.min(innerWidth * 0.42, 210 + Math.random() * 190);
  const spin = 560 + Math.random() * 300;
  const frames = Array.from({ length: 25 }, (_, i) => {
    const t = (i / 24) * seconds;
    const y = -lift * t + 0.5 * pull * t * t;
    return { transform: `translate(${((drift * t) / seconds).toFixed(1)}px, ${y.toFixed(1)}px) rotate(${((spin * t) / seconds).toFixed(1)}deg)` };
  });
  return [frames, { duration: seconds * 1000, fill: "forwards" }];
}

// It comes back down swaying like a leaf, then squashes onto the logo.
const RETURN = [
  [
    { transform: "translate(34px, -150px) rotate(26deg)", easing: "ease-in-out" },
    { transform: "translate(-20px, -96px) rotate(-20deg)", offset: 0.34, easing: "ease-in-out" },
    { transform: "translate(13px, -44px) rotate(14deg)", offset: 0.64, easing: "ease-in" },
    { transform: "translate(0, 3px) scale(1.12, .8)", offset: 0.84, easing: "ease-out" },
    { transform: "translate(0, -5px) scale(.96, 1.07)", offset: 0.92, easing: "ease-in-out" },
    { transform: "none" },
  ],
  { duration: 1500, fill: "forwards" },
];

/**
 * Santa's hat, worn by the S of the header logo. Placed right after the logo's link. Tap it
 * and it flies off to a "ho ho ho", then finds its way back.
 */
export function SantaHat() {
  const hatRef = useRef(null);
  const busyRef = useRef(false);
  const aliveRef = useRef(true);
  const [laughs, setLaughs] = useState(0); // restarts the words

  const knock = async () => {
    const hat = hatRef.current;
    if (!hat || busyRef.current) return;
    busyRef.current = true;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const box = hat.getBoundingClientRect();
    const art = hat.firstElementChild;
    const logo = hat.previousElementSibling?.querySelector("img");

    snow.glints(box.left + box.width / 2, box.top + box.height / 2, 14);
    const flight = calm
      ? art.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, fill: "forwards" })
      : art.animate(...toss(innerHeight - box.top + 80));

    // The very first sound on a page can take a moment to open.
    await Promise.race([sound.hohoho(), wait(1200)]);
    if (!aliveRef.current) return;
    setLaughs((count) => count + 1);
    if (!calm) {
      LAUGH.forEach((delay, i) =>
        logo?.animate([{ transform: "none" }, { transform: `translateY(2px) scale(1.07, ${i === 2 ? 0.86 : 0.9})` }, { transform: "none" }], {
          duration: i === 2 ? 420 : 260,
          delay,
          easing: "ease-out",
        }),
      );
    }

    await wait(AWAY);
    if (!aliveRef.current) return;
    flight.cancel();
    const landing = calm
      ? art.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250 })
      : art.animate(...RETURN);
    if (!calm) setTimeout(() => aliveRef.current && sound.sleighBells(0.5, -0.7), 1250);
    await landing.finished.catch(() => {});
    landing.cancel();
    busyRef.current = false;
  };

  const knockRef = useRef(knock);
  knockRef.current = knock;

  useEffect(() => {
    aliveRef.current = true;
    // At home the logo only scrolls to the top, so a click on it counts too.
    const logo = hatRef.current?.previousElementSibling;
    const onLogo = () => document.getElementById("top") && knockRef.current();
    logo?.addEventListener("click", onLogo);
    const early = setTimeout(() => sound.prepareLaugh(), 5000); // once the page has settled
    return () => {
      clearTimeout(early);
      aliveRef.current = false;
      busyRef.current = false;
      logo?.removeEventListener("click", onLogo);
    };
  }, []);

  return (
    <>
      <button ref={hatRef} type="button" className="santa-hat" aria-label="Knock Santa’s hat off" onPointerEnter={() => sound.prepareLaugh()} onClick={knock}>
        <svg viewBox="0 0 124 92" aria-hidden="true">
          <defs>
            <linearGradient id="hat-felt" x1="0" y1="0" x2=".55" y2="1">
              <stop offset="0" stopColor="#ff5262" />
              <stop offset=".5" stopColor="#d8283c" />
              <stop offset="1" stopColor="#8f0f22" />
            </linearGradient>
            <radialGradient id="hat-fur" cx=".4" cy=".3" r=".8">
              <stop offset="0" stopColor="#fff" />
              <stop offset=".62" stopColor="#eef5fd" />
              <stop offset="1" stopColor="#b9cbe0" />
            </radialGradient>
          </defs>
          {/* Drawn drooping right; the S wears it drooping left. */}
          <g transform="matrix(-1 0 0 1 124 0)">
            <path d="M12 72C13 38 33 7 62 6c26-1 44 20 48 46-8-10-18-13-24-7 1 9 3 17 4 24Z" fill="url(#hat-felt)" />
            <path d="M86 45C80 34 70 27 58 27M28 58c3-14 10-26 20-32" fill="none" stroke="#7a0b1c" strokeOpacity=".5" strokeWidth="2.6" strokeLinecap="round" />
            <g className="hat-pom">
              <path d="M110 44c4-2 8 1 8 5 4 1 5 6 2 9 1 5-3 8-7 7-3 3-9 2-10-2-4-1-6-6-3-9-1-5 3-9 10-10Z" fill="url(#hat-fur)" />
            </g>
            <path
              d="M10 66c2-5 8-6 12-3 3-5 10-5 13-1 4-4 10-4 13 0 4-4 10-4 13 0 4-4 10-4 13 0 4-4 10-3 12 1 6-2 11 2 10 8 3 5 0 11-6 11-3 5-9 5-12 2-4 4-10 3-13 0-4 4-10 3-13 0-4 4-10 3-13 0-4 4-10 3-13 0-4 3-10 2-12-2-6 0-9-6-6-10-2-2-1-5 2-6Z"
              fill="url(#hat-fur)"
            />
          </g>
        </svg>
      </button>
      {laughs > 0 && (
        <span className="hat-laugh" key={laughs} aria-hidden="true">
          <b>Ho</b>
          <b>Ho</b>
          <b>Ho!</b>
          <b>Merry Christmas!</b>
        </span>
      )}
    </>
  );
}
