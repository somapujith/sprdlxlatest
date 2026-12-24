"use client";

import { useSyncExternalStore } from "react";
import { sound } from "@/lib/holiday/sound";

const SERVER_STATE = { enabled: true, playing: false, tune: "" };

/** Header pair: play a carol on the music box, and mute everything. */
export function SoundControls() {
  const { enabled, playing, tune } = useSyncExternalStore(sound.subscribe, sound.getState, () => SERVER_STATE);
  return (
    <div className="holiday-sound" role="group" aria-label="Sound">
      {/* The visible text goes away on small screens, so both buttons are named here. */}
      <button
        type="button"
        className="sound-carol"
        aria-pressed={playing}
        aria-label={playing ? `${tune}, playing. Stop the carol` : "Play a carol"}
        title={playing ? `Stop ${tune}` : "Play a carol"}
        onClick={() => sound.toggleCarol()}
      >
        <span className="sound-badge" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth={playing ? 3.4 : 1.7} strokeLinecap="round" strokeLinejoin="round">
            {playing ? <path d="M8 6v12M16 6v12" /> : <path d="M9 18V6l10-2v11.5M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm10-2.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z" />}
          </svg>
        </span>
        <span className="sound-tune">{playing ? tune : "Play a carol"}</span>
      </button>
      <button type="button" className="sound-toggle" aria-pressed={enabled} aria-label="Sound" title={enabled ? "Mute sound" : "Turn sound on"} onClick={() => sound.toggle()}>
        <span className="sound-bars" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </span>
      </button>
    </div>
  );
}
