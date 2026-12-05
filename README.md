# only-souvlaki

A dedicated, album-themed listening room for Slowdive's *Souvlaki* (Creation Records, CRECD 139, 1993) — featuring all 19 tracks across the original 10-track LP, *Outside Your Room* single cuts, and the *5 EP* + remixes.

## Run Locally

Audio files are excluded from Git (`.gitignore`). Place your local `.mp3` files matching `tracks.js` inside `assets/audio/`, then serve the directory with any static HTTP server (required for ES modules and Web Audio):

```bash
npx serve .
```

or with Python:

```bash
python -m http.server 4173
```

Then open `http://localhost:4173` (or the printed port) in your browser.

## Features

- **Single-viewport desktop sleeve** (`100dvh`) pairing the framed album player on the left with a scrollable tracklist and Creation Records credits on the right.
- **All 19 tracks** organized into Disc I (*Souvlaki*, 1993) and Disc II (*Singles, 5 EP & Remixes*) with instant disc filter tabs.
- **Album-matched typography & palette** set in geometric sans (`Jost`) inspired by the original `s l o w d i v e • souvlaki` sleeve lettering, paired with warm sunlit sepia-gold and auburn tones.
- **Crisp audio-reactive controls**: 64-bar interactive waveform scrubber with hover time preview, circular play progress ring, 3D sleeve tilt, and crisp track-switch transitions.
- **Fullscreen Cover Visuals (`F`)**: immersive fullscreen stage rendering seamless looping visuals of the *Souvlaki* album cover across three selectable modes (`Tape Drift`, `Prism Echo`, `Film Strip` — switch with `V`).
