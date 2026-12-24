// Every sound on the site, synthesised with WebAudio. No audio files.
//
// Browsers only allow audio after a real gesture, so `unlock()` is called from
// the first tap or key press; until then every call below is a silent no-op.
// React reads the state through `subscribe` / `getState`.
//
//   voices -> bus.dry ------------------------------> master -> limiter -> clip
//          -> bus.wet -> pre-delay -> hall reverb ->
//
// Muting closes the AudioContext outright, so nothing can linger; turning the
// sound back on builds a fresh one.
import { CAROLS, HOVER_MELODY } from "./carols";

const STORAGE_KEY = "sprdlx:sound";
const LAUGH_URL = "/media/sounds/santa-ho-ho-ho.mp3";
const CAROL_KEY = "sprdlx:carol"; // this visit: the song playing, or "stopped"
const PENTATONIC = [0, 2, 4, 7, 9];
const MAX_VOICES = 150; // beyond this only the set pieces still play
const SET_PIECES = new Set(["ignite", "landing", "open", "hohoho"]);
const GESTURES = ["pointerdown", "pointerup", "click", "keydown"];
const LOOKAHEAD = 0.45; // seconds of carol scheduled in advance
const frequency = (note) => 440 * 2 ** ((note - 69) / 12);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const between = (min, max) => min + Math.random() * (max - min);

let context = null;
let master = null;
let mainBus = null; // { dry, wet, sources? }
let noiseBuffer = null;
let wind = null; // { gain, band, howl, howlGain } nodes
let windTarget = 0;
let riser = null;
let voices = 0; // sources started and not yet ended
let strumAt = 0;
let hoverStep = 0;
let carolIndex = 0; // Deck the Halls
let stopped = false; // the visitor stopped the music, so it stays off
let carol = null; // { timer, cancelled, bus } while the music box plays
let currentChord = null;
let laugh = null; // the recording, as a promise of its bytes
let laughBuffer = null;
let hidden = false;
let suspendTimer = 0;
const lastPlayed = {};

let state = { enabled: true, playing: false, tune: "" };
const listeners = new Set();
const noteListeners = new Set();

function setState(patch) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

function setEnabled(enabled) {
  setState({ enabled });
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    // Preference just won't persist.
  }
}

function rememberCarol() {
  try {
    sessionStorage.setItem(CAROL_KEY, stopped ? "stopped" : String(carolIndex));
  } catch {
    // Every page then starts from the first song.
  }
}

const isRunning = () => state.enabled && !hidden && context?.state === "running";

/** Rate limit per sound, plus a voice cap, so frantic input never piles up. */
function ready(name, gap) {
  if (!isRunning() || (voices > MAX_VOICES && !SET_PIECES.has(name))) return false;
  const now = performance.now();
  if (now - (lastPlayed[name] ?? -1e9) < gap) return false;
  lastPlayed[name] = now;
  return true;
}

/* ------------------------------------------------------------------ graph */

/** Looping stereo pink noise whose end fades into its start, so no seam. */
function windNoise() {
  const { sampleRate } = context;
  const length = sampleRate * 5;
  const seam = sampleRate / 2;
  const buffer = context.createBuffer(2, length, sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const raw = new Float32Array(length + seam);
    let slow = 0;
    let mid = 0;
    for (let i = 0; i < raw.length; i++) {
      const white = Math.random() * 2 - 1;
      slow = 0.99 * slow + 0.1 * white;
      mid = 0.86 * mid + 0.3 * white;
      raw[i] = (slow + mid + 0.18 * white) * 0.6;
    }
    const data = buffer.getChannelData(channel);
    data.set(raw.subarray(0, length));
    for (let i = 0; i < seam; i++) {
      const t = i / seam;
      data[i] = raw[i] * Math.sqrt(t) + raw[length + i] * Math.sqrt(1 - t);
    }
  }
  return buffer;
}

/** A big soft hall: decaying noise that loses its highs as it fades. */
function hallImpulse() {
  const { sampleRate } = context;
  const length = Math.floor(sampleRate * 2.8);
  const impulse = context.createBuffer(2, length, sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel);
    let smooth = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      smooth += (Math.random() * 2 - 1 - smooth) * (0.1 + 0.62 * (1 - t) ** 3);
      data[i] = smooth * Math.min(1, i / 480) * Math.exp(-5.2 * t) * (1 - t);
    }
  }
  return impulse;
}

function createBus() {
  const dry = context.createGain();
  const wet = context.createGain();
  dry.connect(master);
  wet.connect(mainBus ? mainBus.wet : hallInput());
  return { dry, wet };
}

function hallInput() {
  const preDelay = context.createDelay(0.1);
  const rumble = context.createBiquadFilter();
  const level = context.createGain();
  preDelay.delayTime.value = 0.022;
  rumble.type = "highpass"; // booms stay dry; mud never reaches the tail
  rumble.frequency.value = 160;
  level.gain.value = 1.25;
  preDelay.connect(rumble);
  level.connect(master);
  // The impulse takes a few frames' worth of work, so it follows the gesture
  // that opened the context instead of holding it up.
  const owner = context;
  setTimeout(() => {
    if (owner !== context) return;
    const hall = context.createConvolver();
    hall.buffer = hallImpulse();
    rumble.connect(hall).connect(level);
  }, 60);
  return preDelay;
}

function build() {
  const AudioContextClass = window.AudioContext ?? window.webkitAudioContext;
  if (!AudioContextClass) return false;
  context = new AudioContextClass({ latencyHint: "interactive" });
  const owner = context;
  voices = 0;
  windTarget = 0;
  strumAt = 0;
  // A phone call or a lost output device can stop the context; the next
  // gesture brings it back.
  context.onstatechange = () => {
    if (owner === context && owner.state !== "running" && owner.state !== "closed" && !hidden) wakeOnGesture();
  };

  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -14;
  limiter.knee.value = 16;
  limiter.ratio.value = 5;
  limiter.attack.value = 0.004;
  limiter.release.value = 0.22;
  // Transients the limiter is too slow for round off below full scale.
  const clip = context.createWaveShaper();
  clip.curve = Float32Array.from({ length: 2049 }, (_, i) => {
    const x = i / 1024 - 1;
    const over = Math.abs(x) - 0.6;
    return over <= 0 ? x : Math.sign(x) * (0.6 + 0.32 * Math.tanh(over / 0.32));
  });
  master = context.createGain();
  master.gain.value = 0.85;
  master.connect(limiter).connect(clip).connect(context.destination);

  mainBus = null;
  mainBus = createBus();

  noiseBuffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
  const noise = noiseBuffer.getChannelData(0);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;

  // Nor does the wind need to be there for the first gesture.
  setTimeout(() => owner === context && startWind(), 350);
  return true;
}

/**
 * Wind: noise through a band that opens as you scroll faster, plus a thin
 * resonant howl that only shows up at speed. A slow LFO makes it gust.
 */
function startWind() {
  const source = context.createBufferSource();
  source.buffer = windNoise();
  source.loop = true;
  const band = context.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = 280;
  band.Q.value = 0.7;
  const soften = context.createBiquadFilter();
  soften.type = "lowpass";
  soften.frequency.value = 1500;
  const howl = context.createBiquadFilter();
  howl.type = "bandpass";
  howl.frequency.value = 520;
  howl.Q.value = 14;
  const howlGain = context.createGain();
  howlGain.gain.value = 0;
  const gain = context.createGain();
  gain.gain.value = 0;
  const gust = context.createOscillator();
  const gustDepth = context.createGain();
  gust.frequency.value = 0.13;
  gustDepth.gain.value = 70;
  gust.connect(gustDepth);
  gustDepth.connect(band.frequency);
  gustDepth.connect(howl.frequency);
  source.connect(band).connect(soften).connect(gain).connect(mainBus.dry);
  source.connect(howl).connect(howlGain).connect(gain);
  source.start();
  gust.start();
  wind = { gain, band, howl, howlGain };
}

/** Fades out over a few frames, then frees the whole graph. */
function shutdown() {
  if (!context) return;
  const closing = context;
  sound.chargeEnd();
  master.gain.setTargetAtTime(0, closing.currentTime, 0.015);
  clearTimeout(suspendTimer);
  context = master = mainBus = noiseBuffer = wind = null;
  setTimeout(() => closing.close().catch(() => {}), 120);
}

function wakeOnGesture() {
  const wake = async () => {
    if (await sound.unlock()) GESTURES.forEach((name) => window.removeEventListener(name, wake, true));
  };
  GESTURES.forEach((name) => window.addEventListener(name, wake, true));
}

/* ------------------------------------------------------------- instruments */

function play(source, bus, at, until, offset = 0) {
  const owner = context;
  voices++;
  bus.sources?.add(source);
  source.onended = () => {
    if (owner === context) voices--;
    bus.sources?.delete(source);
  };
  if (offset) source.start(at, offset);
  else source.start(at);
  source.stop(until);
}

function route(node, pan, wet, bus = mainBus) {
  const panner = context.createStereoPanner();
  panner.pan.value = clamp(pan, -1, 1);
  node.connect(panner).connect(bus.dry);
  if (wet > 0) {
    const send = context.createGain();
    send.gain.value = wet;
    panner.connect(send).connect(bus.wet);
  }
}

// Partials as [frequency ratio, level, share of the decay]. The near-unison
// pair in the tuned sets beats slowly, which keeps sine tones from going flat.
const MUSIC_BOX = [
  [1, 0.8, 1],
  [1.003, 0.34, 0.9],
  [2.004, 0.24, 0.55],
  [3.01, 0.11, 0.3],
  [5.42, 0.08, 0.12],
];
const ICE = [
  [1, 0.8, 1],
  [2.756, 0.3, 0.42],
  [5.404, 0.12, 0.18],
];
// No minor-third partial here: it would clash inside a major chord.
const CHIME = [
  [0.5, 0.3, 1.15],
  [1, 0.8, 1],
  [1.004, 0.4, 0.95],
  [2, 0.34, 0.6],
  [2.76, 0.14, 0.34],
  [4.07, 0.07, 0.2],
];
const CHURCH = [
  [0.5, 0.45, 1.2],
  [1, 0.9, 1],
  [1.19, 0.38, 0.8],
  [1.5, 0.16, 0.55],
  [2, 0.42, 0.6],
  [2.74, 0.2, 0.36],
  [4.1, 0.1, 0.2],
];

/** Struck metal or glass: a sine fundamental with fast-dying partials. */
function bell(note, { at = context.currentTime, gain = 0.12, decay = 1.6, pan = 0, wet = 0.6, partials = MUSIC_BOX, bus = mainBus } = {}) {
  const base = frequency(note);
  const voice = context.createGain();
  voice.gain.value = gain;
  route(voice, pan, wet, bus);
  for (const [ratio, level, life] of partials) {
    if (base * ratio > 14000) continue;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    const length = Math.max(0.05, decay * life);
    oscillator.frequency.value = base * ratio;
    envelope.gain.setValueAtTime(0, at);
    envelope.gain.linearRampToValueAtTime(level, at + 0.003);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
    oscillator.connect(envelope).connect(voice);
    play(oscillator, bus, at, at + length + 0.02);
  }
}

/** Filtered noise with a swept band: crunches, whooshes, pops. */
function hiss({ at = context.currentTime, from = 1000, to = 1000, q = 1, gain = 0.1, attack = 0.005, length = 0.2, pan = 0, wet = 0.2, type = "bandpass" }) {
  const source = context.createBufferSource();
  source.buffer = noiseBuffer;
  source.loop = true; // long sweeps must not run off the end of the buffer
  const filter = context.createBiquadFilter();
  filter.type = type;
  filter.Q.value = q;
  filter.frequency.setValueAtTime(from, at);
  filter.frequency.exponentialRampToValueAtTime(to, at + length);
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.0001, at);
  envelope.gain.linearRampToValueAtTime(gain, at + attack);
  envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
  source.connect(filter).connect(envelope);
  route(envelope, pan, wet);
  play(source, mainBus, at, at + length + 0.02, Math.random() * 1.9);
}

/** Pitched drop: footsteps in snow, booms, sub hits. */
function thump({ at = context.currentTime, from = 120, to = 40, gain = 0.3, length = 0.4, type = "sine", pan = 0, wet = 0.1 }) {
  const oscillator = context.createOscillator();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(from, at);
  oscillator.frequency.exponentialRampToValueAtTime(to, at + length * 0.8);
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0, at);
  envelope.gain.linearRampToValueAtTime(gain, at + 0.006);
  envelope.gain.exponentialRampToValueAtTime(0.0001, at + length);
  oscillator.connect(envelope);
  route(envelope, pan, wet);
  play(oscillator, mainBus, at, at + length + 0.02);
}

/** A strap of small brass jingles: clusters of very high, very short partials. */
function jingles({ at = context.currentTime, gain = 0.05, pan = 0, hits = 1, gap = 0.17 }) {
  for (let hit = 0; hit < hits; hit++) {
    // Every other shake is lighter and a touch late, like a trotting horse.
    const light = hit % 2 === 1;
    const start = at + hit * gap + (light ? 0.012 : 0);
    const accent = light ? 0.55 : 1;
    hiss({ at: start, from: 7600, to: 6400, q: 1.8, gain: gain * 0.7 * accent, length: 0.09, pan, wet: 0.3 });
    for (let i = 0; i < 5; i++) {
      const pitch = between(3600, 7200);
      thump({ at: start + Math.random() * 0.03, from: pitch, to: pitch * 0.995, gain: gain * 0.42 * accent, length: between(0.09, 0.3), pan: pan + between(-0.2, 0.2), wet: 0.45 });
    }
  }
}

/** Notes that always agree with whatever the music box is playing. */
function consonant(step) {
  if (currentChord) {
    const [root, shape] = currentChord;
    return root + 24 + shape[step % shape.length] + 12 * (Math.floor(step / shape.length) % 2);
  }
  return HOVER_MELODY[step % HOVER_MELODY.length];
}

/* -------------------------------------------------------------- music box */

function playCarol(index = carolIndex) {
  carolIndex = index % CAROLS.length;
  stopped = false;
  rememberCarol();
  const song = CAROLS[carolIndex];
  const beat = 60 / song.bpm;
  const bus = { ...createBus(), sources: new Set() };
  const token = { cancelled: false, timer: 0, bus };
  carol = token;
  currentChord = null;
  setState({ playing: true, tune: song.title });

  let noteIndex = 0;
  let bar = 0;
  let noteTime = context.currentTime + 0.12;
  let barTime = noteTime;

  const announce = (note, at) => {
    const delay = Math.max(0, (at - context.currentTime) * 1000);
    setTimeout(() => !token.cancelled && noteListeners.forEach((listener) => listener(note)), delay);
  };

  // Everything runs on the audio clock, so a hidden tab simply holds the tune.
  const schedule = () => {
    if (token.cancelled) return;
    const now = context.currentTime;
    // A long main-thread stall must not dump the missed notes all at once.
    const next = Math.min(bar < song.chords.length ? barTime : Infinity, noteIndex < song.notes.length ? noteTime : Infinity);
    if (next < now) {
      noteTime += now - next + 0.03;
      barTime += now - next + 0.03;
    }
    while (bar < song.chords.length && barTime < now + LOOKAHEAD) {
      const chord = song.chords[bar];
      if (chord) {
        const [root, shape] = chord;
        currentChord = chord;
        bell(root, { at: barTime, gain: 0.1, decay: 2.6, wet: 0.4, partials: CHIME, bus });
        for (let i = 1; i < song.beatsPerBar; i++) {
          bell(root + 12 + shape[i % shape.length], { at: barTime + i * beat, gain: 0.034, decay: 1.1, pan: i % 2 ? -0.4 : 0.4, wet: 0.6, bus });
        }
      }
      barTime += song.beatsPerBar * beat;
      bar++;
    }
    while (noteIndex < song.notes.length && noteTime < now + LOOKAHEAD) {
      const [note, beats] = song.notes[noteIndex++];
      if (note) {
        bell(note, { at: noteTime, gain: 0.12 * between(0.9, 1.05), decay: 1.3 + 0.35 * Math.min(beats, 3), pan: (note - 74) * 0.03, wet: 0.75, bus });
        announce(note, noteTime);
      }
      noteTime += beats * beat;
    }
    const finished = noteIndex >= song.notes.length && bar >= song.chords.length;
    if (finished && now >= noteTime) currentChord = null;
    if (finished && now >= noteTime + 1.6) playCarol(carolIndex + 1);
    else token.timer = setTimeout(schedule, 90);
  };
  schedule();
}

function stopCarol() {
  if (carol) {
    carol.cancelled = true;
    clearTimeout(carol.timer);
    if (context) {
      const now = context.currentTime;
      const { dry, wet, sources } = carol.bus;
      dry.gain.setTargetAtTime(0, now, 0.03);
      wet.gain.setTargetAtTime(0, now, 0.03);
      sources.forEach((source) => source.stop(now + 0.25));
    }
  }
  carol = null;
  currentChord = null;
  if (state.playing) setState({ playing: false, tune: "" });
}

/* ------------------------------------------------------------- public API */

export const sound = {
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getState: () => state,
  onNote(listener) {
    noteListeners.add(listener);
    return () => noteListeners.delete(listener);
  },

  /** Reads the saved preferences. Call once on the client. */
  restore() {
    try {
      const saved = sessionStorage.getItem(CAROL_KEY);
      stopped = saved === "stopped";
      if (Number(saved) < CAROLS.length) carolIndex = Number(saved);
      if (state.enabled && localStorage.getItem(STORAGE_KEY) === "off") setState({ enabled: false });
    } catch {
      // Storage can be blocked; the default stays.
    }
  },

  /** Must run inside a user gesture. Resolves true once audio is running. */
  async unlock() {
    if (!state.enabled) return false;
    if (!context && !build()) return false;
    if (context.state !== "running") await context.resume().catch(() => {});
    return context?.state === "running"; // may have been muted meanwhile
  },

  /**
   * Opens the audio without a gesture, for browsers that allow it: some do on
   * sites the visitor has already clicked around. Elsewhere it stays silent
   * until unlock() runs.
   */
  async prime() {
    if (!state.enabled || stopped || (!context && !build())) return;
    for (let i = 0; i < 8 && context && context.state !== "running"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
  },

  /** The music plays by default, unless the visitor muted or stopped it. */
  autoplay() {
    if (!stopped && !state.playing && isRunning()) playCarol();
  },

  /** Page hidden / visible. */
  suspend() {
    hidden = true;
    if (!context) return;
    sound.chargeEnd();
    master.gain.setTargetAtTime(0, context.currentTime, 0.015);
    clearTimeout(suspendTimer);
    suspendTimer = setTimeout(() => context?.suspend().catch(() => {}), 90);
  },
  resume() {
    hidden = false;
    clearTimeout(suspendTimer);
    if (!context) return;
    const owner = context;
    owner.resume().catch(() => {});
    master.gain.setTargetAtTime(0.85, owner.currentTime, 0.12);
    // iOS may insist on a fresh gesture after the page was in the background.
    setTimeout(() => {
      if (owner === context && owner.state !== "running" && !hidden) wakeOnGesture();
    }, 400);
  },

  async toggle() {
    if (state.enabled) {
      stopCarol();
      shutdown();
      setEnabled(false);
      return;
    }
    setEnabled(true);
    if ((await sound.unlock()) && ready("chime", 150)) {
      [72, 76, 79, 84].forEach((note, i) => bell(note, { at: context.currentTime + 0.07 * i, gain: 0.08 }));
    }
    sound.autoplay();
  },

  async toggleCarol() {
    if (state.playing) {
      stopped = true;
      rememberCarol();
      return stopCarol();
    }
    if (!state.enabled) setEnabled(true);
    if (!(await sound.unlock()) || !state.enabled || state.playing) return;
    playCarol(0); // from the top: Deck the Halls
  },

  /** 0..1 scroll speed. Wind also needs a slow decay, so call it every frame. */
  wind(amount) {
    if (!isRunning() || !wind) return;
    if (amount === 0 && windTarget === 0 && wind.settled) return;
    windTarget += (clamp(amount, 0, 1) - windTarget) * 0.12;
    if (windTarget < 0.001) windTarget = 0;
    wind.settled = windTarget === 0;
    const now = context.currentTime;
    const speed = windTarget;
    wind.gain.gain.setTargetAtTime(0.007 + 0.12 * speed, now, 0.12);
    wind.band.frequency.setTargetAtTime(280 + 720 * speed, now, 0.15);
    wind.howl.frequency.setTargetAtTime(480 + 560 * speed, now, 0.3);
    wind.howlGain.gain.setTargetAtTime(0.9 * speed * speed, now, 0.2);
  },

  tick() {
    if (ready("tick", 45)) bell(between(96, 101), { gain: 0.024, decay: 0.14, wet: 0.35, partials: ICE });
  },
  tap() {
    if (!ready("tap", 60)) return;
    thump({ from: 420, to: 150, gain: 0.1, length: 0.09, type: "triangle" });
    hiss({ from: 2600, to: 1500, gain: 0.045, length: 0.06 });
  },
  /** Each hover plays the next note of Jingle Bells (or fits the carol). */
  hover(pan = 0) {
    if (ready("hover", 110)) bell(consonant(hoverStep++), { gain: 0.085, pan });
  },
  bulb(note, pan = 0) {
    if (!ready(`bulb${note}`, 140)) return;
    // Bulbs brushed in one sweep spread out like a harp instead of landing together.
    const now = context.currentTime;
    strumAt = clamp(strumAt + 0.026, now, now + 0.5);
    const crowd = (strumAt - now) / 0.5;
    bell(note + 12, { at: strumAt, gain: 0.08 * (1 - 0.6 * crowd), decay: 1.3, pan });
  },
  /** Snowball bursting on the sky. */
  burst(pan = 0) {
    if (!ready("burst", 90)) return;
    const now = context.currentTime;
    hiss({ from: 700, to: 2600, q: 0.7, gain: 0.26, length: 0.16, pan, wet: 0.3 });
    hiss({ at: now + 0.03, from: 4600, to: 1900, q: 1.1, gain: 0.08, length: 0.4, pan, wet: 0.4 });
    thump({ from: 190, to: 62, gain: 0.3, length: 0.18, pan });
    for (let i = 0; i < 5; i++) {
      const note = 84 + PENTATONIC[Math.floor(Math.random() * 5)] + (i > 2 ? 12 : 0);
      bell(note, { at: now + 0.05 + i * 0.05, gain: 0.034, decay: 0.8, pan: pan + between(-0.3, 0.3), wet: 0.9, partials: ICE });
    }
  },
  /** Snow compressing: a few tiny grains rather than one burst. */
  crunch(pan = 0, amount = 1) {
    if (!ready("crunch", 55)) return;
    const now = context.currentTime;
    for (let i = 0; i < 3; i++) {
      hiss({ at: now + i * between(0.014, 0.03), from: between(1300, 2400), to: 800, q: 1.3, gain: 0.13 * amount * (1 - 0.25 * i), attack: 0.003, length: between(0.03, 0.07), pan, wet: 0.08 });
    }
  },
  sleighBells(amount = 1, pan = 0, hits = 1) {
    if (ready("sleigh", 95)) jingles({ gain: 0.075 * amount, pan, hits });
  },
  /** Fetches the recording of Santa ahead of the first click on his hat. */
  prepareLaugh() {
    laugh ??= fetch(LAUGH_URL)
      .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(response.statusText))))
      .catch(() => {
        laugh = null; // try again next time
      });
    return laugh;
  },
  /** "Ho ho ho! Merry Christmas!" Resolves once he starts, or can't. */
  async hohoho() {
    const [running, bytes] = await Promise.all([sound.unlock(), sound.prepareLaugh()]);
    if (!running || !bytes) return;
    // Decoding empties the bytes it is given, so it gets a copy.
    laughBuffer ??= await context.decodeAudioData(bytes.slice(0)).catch(() => null);
    if (!laughBuffer || !ready("hohoho", 900)) return;
    const now = context.currentTime;
    // The music steps back while he speaks.
    if (carol) {
      for (const { gain } of [carol.bus.dry, carol.bus.wet]) {
        gain.setTargetAtTime(0.25, now, 0.05);
        gain.setTargetAtTime(1, now + 3.3, 0.4);
      }
    }
    const source = context.createBufferSource();
    const level = context.createGain();
    source.buffer = laughBuffer;
    level.gain.value = 0.62;
    source.connect(level);
    route(level, -0.2, 0.12);
    play(source, mainBus, now, now + laughBuffer.duration);
  },
  open() {
    if (!ready("open", 200)) return;
    const now = context.currentTime;
    hiss({ from: 260, to: 2800, q: 0.8, gain: 0.14, attack: 0.42, length: 0.85, wet: 0.5 });
    thump({ from: 120, to: 42, gain: 0.32, length: 0.9 });
    [0, 4, 7, 12, 16].forEach((step, i) => bell(72 + step, { at: now + 0.22 + i * 0.075, gain: 0.07, decay: 2, pan: -0.4 + 0.2 * i, wet: 0.9 }));
  },
  close() {
    if (!ready("close", 200)) return;
    const now = context.currentTime;
    hiss({ from: 2200, to: 240, q: 0.8, gain: 0.12, attack: 0.06, length: 0.6, wet: 0.4 });
    [79, 76, 72].forEach((note, i) => bell(note, { at: now + i * 0.08, gain: 0.055, decay: 1.2 }));
  },
  /** Passing a venture on the way down. */
  station(index) {
    if (!ready("station", 260)) return;
    const root = 60 + [0, 2, 4, 5, 7, 9, 12][index % 7];
    thump({ from: 98, to: 46, gain: 0.2, length: 0.6 });
    bell(root, { gain: 0.09, decay: 2.6, wet: 1, partials: CHIME });
    bell(root + 7, { at: context.currentTime + 0.07, gain: 0.05, decay: 2.2, wet: 1, pan: 0.3 });
  },
  landing() {
    if (!ready("landing", 1200)) return;
    const now = context.currentTime;
    thump({ from: 96, to: 30, gain: 0.52, length: 2.2, wet: 0.4 });
    thump({ from: 230, to: 62, gain: 0.2, length: 0.5, type: "triangle", wet: 0.6 }); // audible on small speakers
    hiss({ from: 1400, to: 90, q: 0.5, gain: 0.24, length: 1.8, type: "lowpass", wet: 0.7 });
    [48, 55, 60, 64, 67].forEach((note, i) => bell(note, { at: now + 0.05 * i, gain: 0.085, decay: 4.2, wet: 1, partials: CHIME }));
  },
  gong() {
    if (ready("gong", 160)) bell(48 + PENTATONIC[Math.floor(Math.random() * 5)], { gain: 0.095, decay: 3.8, wet: 1, partials: CHURCH });
  },
  /** Snow sliding off a tree. */
  shake(pan = 0) {
    if (!ready("shake", 90)) return;
    hiss({ from: 2100, to: 450, q: 0.6, gain: 0.15, attack: 0.03, length: 0.4, pan });
    thump({ at: context.currentTime + 0.16, from: 120, to: 52, gain: 0.18, length: 0.2, pan });
  },
  switch(on, pan = 0) {
    if (!ready("switch", 60)) return;
    hiss({ from: on ? 2400 : 1500, to: 900, q: 1.5, gain: 0.09, attack: 0.002, length: 0.03, pan });
    thump({ from: on ? 620 : 400, to: on ? 760 : 240, gain: 0.08, length: 0.05, type: "triangle", pan });
    if (on) bell(79, { gain: 0.035, decay: 0.8, pan });
  },
  /** Crystal growing: a quick run of glassy notes. */
  crystal() {
    if (!ready("crystal", 160)) return;
    const now = context.currentTime;
    for (let i = 0; i < 9; i++) bell(76 + PENTATONIC[i % 5] + 12 * Math.floor(i / 5), { at: now + i * 0.062, gain: 0.045, decay: 1.2, pan: -0.5 + i * 0.12, wet: 1, partials: ICE });
  },

  /** Rising tension while the tree charges; `amount` is 0..1. Call every frame. */
  charge(amount) {
    if (!isRunning()) return;
    const now = context.currentTime;
    if (!riser) {
      const gain = context.createGain();
      const filter = context.createBiquadFilter();
      const flurry = context.createBiquadFilter();
      const flurryGain = context.createGain();
      gain.gain.value = 0;
      filter.type = "lowpass";
      filter.frequency.value = 220;
      filter.Q.value = 2;
      flurry.type = "bandpass";
      flurry.frequency.value = 500;
      flurry.Q.value = 1.4;
      flurryGain.gain.value = 0.35;
      const tones = [0, 7, 12].map((step) => {
        const oscillator = context.createOscillator();
        oscillator.type = "sawtooth";
        oscillator.frequency.value = frequency(36 + step);
        oscillator.detune.value = between(-9, 9);
        oscillator.connect(filter);
        oscillator.start();
        return { oscillator, step };
      });
      const snowfall = context.createBufferSource();
      snowfall.buffer = noiseBuffer;
      snowfall.loop = true;
      snowfall.connect(flurry).connect(flurryGain).connect(gain);
      snowfall.start();
      filter.connect(gain);
      route(gain, 0, 0.5);
      riser = { context, gain, filter, flurry, tones, snowfall, timer: 0 };
    }
    // Ends by itself if whoever is charging goes away without saying so.
    clearTimeout(riser.timer);
    riser.timer = setTimeout(sound.chargeEnd, 400);
    riser.gain.gain.setTargetAtTime(0.016 + 0.05 * amount, now, 0.05);
    riser.filter.frequency.setTargetAtTime(220 + 2300 * amount * amount, now, 0.05);
    riser.flurry.frequency.setTargetAtTime(500 + 3000 * amount, now, 0.05);
    riser.tones.forEach(({ oscillator, step }) => oscillator.frequency.setTargetAtTime(frequency(36 + step + 12 * amount), now, 0.05));
    if (ready("chargeNote", 150 - 80 * amount)) {
      const step = Math.floor(amount * 14.9);
      bell(67 + PENTATONIC[step % 5] + 12 * Math.floor(step / 5), { gain: 0.04 + 0.02 * amount, decay: 0.7, pan: between(-0.6, 0.6) });
    }
  },
  chargeEnd() {
    if (!riser) return;
    const { context: owner, gain, tones, snowfall, timer } = riser;
    riser = null;
    clearTimeout(timer);
    const now = owner.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setTargetAtTime(0, now, 0.06);
    [snowfall, ...tones.map(({ oscillator }) => oscillator)].forEach((source) => source.stop(now + 0.5));
  },
  ignite() {
    sound.chargeEnd();
    if (!ready("ignite", 500)) return;
    const now = context.currentTime;
    thump({ from: 130, to: 32, gain: 0.55, length: 1.7, wet: 0.4 });
    thump({ from: 320, to: 70, gain: 0.2, length: 0.45, type: "triangle", wet: 0.6 });
    hiss({ from: 4200, to: 300, q: 0.5, gain: 0.26, length: 1.4, wet: 0.8 });
    [48, 55, 60, 64].forEach((note) => bell(note, { gain: 0.095, decay: 4.5, wet: 1, partials: CHIME }));
    [72, 76, 79, 84, 88, 91, 96].forEach((note, i) => bell(note, { at: now + 0.09 * i, gain: 0.08, decay: 2.2, pan: Math.sin(i) * 0.6, wet: 1 }));
    jingles({ at: now + 0.2, gain: 0.06, hits: 8, gap: 0.15 });
  },
  firework(pan = 0) {
    if (!ready("firework", 110)) return;
    const now = context.currentTime;
    thump({ from: 150, to: 46, gain: 0.26, length: 0.45, pan, wet: 0.7 });
    hiss({ from: 1600, to: 260, q: 0.5, gain: 0.17, length: 0.6, pan, wet: 0.9 });
    for (let i = 0; i < 9; i++) {
      const pitch = between(3200, 5800);
      hiss({ at: now + 0.14 + Math.random() * 0.75, from: pitch, to: pitch * 0.8, q: 3, gain: 0.05, attack: 0.002, length: 0.035, pan: pan + between(-0.35, 0.35), wet: 0.6 });
    }
  },
};
