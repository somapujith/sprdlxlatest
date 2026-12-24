// Public-domain carols for the music box, written as [midi note, beats].
// A note of null is a rest. `chords` holds one chord per bar as a midi root
// plus intervals, so notes must add up to beatsPerBar in every bar.

const MAJOR = [0, 4, 7];
const MINOR = [0, 3, 7];

const C = [48, MAJOR];
const F = [53, MAJOR];
const G = [43, MAJOR];
const D7 = [50, [0, 4, 10]];
const E7 = [40, [0, 4, 10]];
const Am = [45, MINOR];

// Leontovych's four-note bell motif, over a bass line that walks down.
const motif = (top, second, low) => [
  [top, 1],
  [second, 0.5],
  [top, 0.5],
  [low, 1],
];
const repeat = (bars, notes) => Array.from({ length: bars }, () => notes).flat();
const low = motif(70, 69, 67);
const third = motif(74, 72, 70); // the same bells a third up, in G minor
const high = motif(82, 81, 79);
// G minor held over each bass note, so the motif never fights the harmony.
const walk = [
  [43, MINOR],
  [41, [2, 5, 9]],
  [39, MAJOR],
  [38, [5, 8, 12]],
];

const JINGLE = [
  [76, 1], [76, 1], [76, 2],
  [76, 1], [76, 1], [76, 2],
  [76, 1], [79, 1], [72, 1.5], [74, 0.5],
  [76, 4],
  [77, 1], [77, 1], [77, 1.5], [77, 0.5],
  [77, 1], [76, 1], [76, 1], [76, 0.5], [76, 0.5],
];

const DECK_LINE = [
  [79, 1.5], [77, 0.5], [76, 1], [74, 1],
  [72, 1], [74, 1], [76, 1], [72, 1],
  [74, 0.5], [76, 0.5], [77, 0.5], [74, 0.5], [76, 1.5], [74, 0.5],
  [72, 1], [71, 1], [72, 2],
];

// The play button always starts with the first one; the rest follow in order.
export const CAROLS = [
  {
    title: "Deck the Halls",
    bpm: 168,
    beatsPerBar: 4,
    notes: [
      ...DECK_LINE,
      ...DECK_LINE,
      [74, 1.5], [76, 0.5], [77, 1], [74, 1],
      [76, 1.5], [77, 0.5], [79, 1], [74, 1],
      [76, 0.5], [78, 0.5], [79, 1], [81, 0.5], [83, 0.5], [84, 1],
      [83, 1], [81, 1], [79, 2],
      [79, 1.5], [77, 0.5], [76, 1], [74, 1],
      [72, 1], [74, 1], [76, 1], [72, 1],
      [81, 0.5], [81, 0.5], [81, 0.5], [81, 0.5], [79, 1.5], [77, 0.5],
      [76, 1], [74, 1], [72, 2],
    ],
    chords: [C, C, G, C, C, C, G, C, G, C, Am, G, C, C, F, C],
  },
  {
    title: "Carol of the Bells",
    bpm: 164,
    beatsPerBar: 3,
    notes: [...repeat(8, low), ...repeat(4, high), ...repeat(4, low), ...repeat(4, third), ...repeat(4, high), ...repeat(4, low), [67, 3]],
    chords: [null, null, null, null, ...repeat(6, walk), [43, MINOR]],
  },
  {
    title: "Jingle Bells",
    bpm: 184,
    beatsPerBar: 4,
    notes: [
      ...JINGLE,
      [76, 1], [74, 1], [74, 1], [76, 1],
      [74, 2], [79, 2],
      ...JINGLE,
      [79, 1], [79, 1], [77, 1], [74, 1],
      [72, 4],
    ],
    chords: [C, C, C, C, F, C, D7, G, C, C, C, C, F, C, G, C],
  },
  {
    title: "Silent Night",
    bpm: 96,
    beatsPerBar: 3,
    notes: [
      [67, 1.5], [69, 0.5], [67, 1], [64, 3],
      [67, 1.5], [69, 0.5], [67, 1], [64, 3],
      [74, 2], [74, 1], [71, 3],
      [72, 2], [72, 1], [67, 3],
      [69, 2], [69, 1], [72, 1.5], [71, 0.5], [69, 1],
      [67, 1.5], [69, 0.5], [67, 1], [64, 3],
      [69, 2], [69, 1], [72, 1.5], [71, 0.5], [69, 1],
      [67, 1.5], [69, 0.5], [67, 1], [64, 3],
      [74, 2], [74, 1], [77, 1.5], [74, 0.5], [71, 1],
      [72, 3], [76, 3],
      [72, 1], [67, 1], [64, 1], [67, 1.5], [65, 0.5], [62, 1],
      [60, 6],
    ],
    chords: [C, C, C, C, G, G, C, C, F, F, C, C, F, F, C, C, G, G, C, C, C, G, C, C],
  },
  {
    title: "We Wish You a Merry Christmas",
    bpm: 168,
    beatsPerBar: 3,
    notes: [
      [null, 2], [67, 1],
      [72, 1], [72, 0.5], [74, 0.5], [72, 0.5], [71, 0.5],
      [69, 1], [69, 1], [69, 1],
      [74, 1], [74, 0.5], [76, 0.5], [74, 0.5], [72, 0.5],
      [71, 1], [67, 1], [67, 1],
      [76, 1], [76, 0.5], [77, 0.5], [76, 0.5], [74, 0.5],
      [72, 1], [69, 1], [67, 0.5], [67, 0.5],
      [69, 1], [74, 1], [71, 1],
      [72, 2], [67, 1],
      [72, 1], [72, 1], [72, 1],
      [71, 2], [71, 1],
      [72, 1], [71, 1], [69, 1],
      [67, 2], [74, 1],
      [76, 1], [74, 1], [72, 1],
      [79, 1], [67, 1], [67, 0.5], [67, 0.5],
      [69, 1], [74, 1], [71, 1],
      [72, 3],
    ],
    chords: [null, C, F, D7, G, E7, Am, G, C, C, G, Am, G, C, C, G, C],
  },
];

/** The melody visitors play, one note per hover, without knowing it. */
export const HOVER_MELODY = CAROLS.find(({ title }) => title === "Jingle Bells").notes.map(([note]) => note);

/** Diatonic scale for the light string under the browser edge. */
export const BULB_SCALE = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84, 86, 88, 89];
