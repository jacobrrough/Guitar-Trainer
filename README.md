# Guitar Trainer

A free, open-source guitar trainer in the spirit of Yousician and Rocksmith, built for the
browser. Load a song you own, pick a difficulty, play along on your real guitar and get
scored in real time. Comes with a chromatic tuner and a metronome. No account, no
subscription, no servers: your audio and progress never leave your device.

The same app also teaches singing: finding your easy notes, a ten-lesson course, daily
practice and ten songs, scored on whether you are on the note. See
[Singing](#singing) for how to start and what to know about it.

> Status: early but playable (v0.1). See [docs/ROADMAP.md](docs/ROADMAP.md) for what's next.

## Features

- **First steps for complete beginners** – a Start Here wizard (played before? acoustic or
  electric? which hand strums? minutes a day), a microphone check and a guided string-by-string
  tune-up, then a ten-lesson course: hold it and pick it, first frets, crossing strings, your
  first chords, three-chord songs, rhythm and a first riff. Every lesson is learn (an illustrated
  card), try (a drill with the part played first) and play (a bundled public-domain tune).
- **Daily coach** – open the app and get today's session: warm-up, a focused technique
  exercise at the right tempo, your song at the right level, a review of earlier
  material, and a skill check when one is due. Every block is scored and feeds a per-skill
  rating; tempos adapt rep by rep; weekly checkpoints and monthly assessments keep the
  plan honest. Brand-new players start with first steps (open strings, first frets,
  half notes, the sparsest song level) and can hear every drill before playing it;
  drills then cover picking, chords, legato, slides, bends and ear training
  (listen, then find the note). Milestones mark bands, tempos, unlocks and streaks.
  Progress page with a skill map, rating history and milestones; training data can be
  exported and imported as JSON. Design: [docs/ADAPTIVE_TRAINING.md](docs/ADAPTIVE_TRAINING.md).
- **Play along with difficulty levels** – every song gets six auto-generated levels, from a
  sparse "one note per bar" skeleton up to the full transcription. Low levels keep the
  structurally important notes (downbeats, long notes, phrase starts) and simplify chords
  (root → two neighbouring strings → triad → full voicing). Yousician-style progression,
  Rocksmith-style note thinning.
- **Scrolling note highway** – strings as colour-coded lanes, fret numbers (or note names),
  sustain tails, chord names, technique marks (hammer-on, slide, bend…), count-in, streaks and
  multipliers, results with per-level best scores.
- **Real-time scoring that listens for your stroke** – an AudioWorklet analyses the
  microphone on the audio thread. A note or chord counts when its own harmonics rise out of
  what was ringing a moment before, and it is timed from the attack, so a string that is
  still ringing, the drums or a different chord do not score. A latency calibration wizard
  covers Bluetooth headphones and USB interfaces. Bends are judged on the pitch you reach.
  The scoring is checked by a virtual player: a recorded guitar plays every lesson through
  the same code, right, wrong and not at all.
- **Slow-down and section practice** – 50–100 % speed without changing pitch; loop any bar
  range, and let the player step the speed up when a pass is clean or down when it is not.
- **Three ways to get a chart**
  - Guitar Pro (`.gp`, `.gp3`–`.gp5`, `.gpx`) and MusicXML via [alphaTab] – repeats, tempo
    changes, capo and techniques are preserved.
  - MIDI – pick the track; string/fret positions are assigned automatically.
  - Nothing at all – the app listens to the audio with Spotify's [Basic Pitch] model, running
    locally in a Web Worker, and estimates the tempo. Best with exposed guitar parts.
- **Tuner** – chromatic with per-string targets for standard, drop, open, 7-string, bass and
  ukulele tunings; adjustable reference pitch.
- **Metronome** – 30–300 bpm, time signatures, subdivisions, accents, tap tempo, keyboard
  control, sample-accurate clicks.
- **Demo song and starter songs** – played by a recorded steel-string guitar, so you can
  try everything without any files and hear what each part should sound like.
- **Installable PWA** – offline-capable service worker, home-screen icons, iOS audio
  session handling, wake lock, phone layout with tap-to-pause, and an icon badge while
  today's session is still waiting.
- **Singing** – a "Guitar | Singing" switch turns the app
  into a singing trainer with its own profile, plan and progress. A range finder (hum one
  note, slide down and up) finds your easy notes, and every exercise and song is placed
  inside them. Notes are drawn as bars on pitch lanes with a dot for your voice; a note
  counts when enough of it is sung in tune, in any octave. Twelve skills with
  call-and-answer exercises, a ten-lesson First steps course, ten public-domain songs at
  six levels (from echoing one line to a performance), a weekly check, and a "My voice is
  tired" button that ends the day without penalty. On a bare phone you sing to a click and
  a starting note, so the app cannot score its own sound; with headphones a guide voice
  and guitar chords play along. Design and limits: [docs/SINGING.md](docs/SINGING.md).

## On your iPhone

The app is published from this repository with GitHub Pages at
**<https://jacobrrough.github.io/Guitar-Trainer/>** (the `CI & Deploy` workflow builds and
publishes every push to the default branch).

Guitar Trainer is built iPhone-first as an installable web app: open it in Safari, tap
**Share → Add to Home Screen**, and it runs full screen, offline, with your songs saved on
the device. Plug a guitar in through a class-compliant interface or use wired headphones
with the built-in mic; calibrate once in Settings. New versions arrive by themselves
(Settings → About shows the version and can check for a newer one). Details, limitations
and the optional native build with Capacitor are in [docs/IOS.md](docs/IOS.md).

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
```

Other scripts:

```bash
npm test           # unit tests (Vitest)
npm run build      # production build in dist/
npm run preview    # serve the production build
npm run test:e2e   # Playwright smoke test against the build (uses a fake microphone)
npm run test:student   # a recorded guitar "plays" calibration, lesson 1, songs and a day's plan into the real app
npm run test:singer    # a computed voice sings into the real app: one exercise in every way that matters, then a walk through the whole singing side
npm run typecheck
npm run typecheck:tests   # the test files, which the app build leaves out
```

`test:student` and `test:singer` build the app first. `E2E_OUTPUT=<folder>` sends their
rendered takes and screenshots somewhere other than `e2e/output`. The singer's two parts run
side by side (about nine minutes); `JOBS=1` runs them one after the other, and
`ONLY=<part>` runs one part of the walk (`first-screen`, `set-up`, `lessons`, `today`,
`song`, `check`, `backup` …) or `proof` for the first part alone.

Deploying is a static upload of `dist/`. The included GitHub Actions workflow runs the tests and
publishes to GitHub Pages on every push to `main` (enable it once in *Settings → Pages →
Source: GitHub Actions*). For hosting under a sub-path, build with `BASE_PATH=/your-path/`.

## Singing

Singing is part of the app on every device. A "Guitar | Singing" switch stands above Today,
Songs and Progress (under the app's name on a wide screen), and the first screen of the
set-up has a line for someone who came to sing: **I am here to sing**. Either way the singing
set-up starts: a few questions, a microphone check and the range finder. Guitar and singing
each have their own profile, plan and progress, and neither touches the other's data.

What to know before relying on it: the scoring of singing is proven with a computed singer,
a model of a voice that goes through the same analyser and tracker as a microphone would,
and in a browser, where that singer sings one exercise in every way that matters and then
walks through the whole singing side: the set-up, the first lessons, a day's plan, a song,
the weekly check, a backup and a reset. No person has sung into it and it has not run on a
phone. The model has no vocal fry, no break into the light voice and no child's voice. The
checks that need a real phone and a real voice are listed in
[docs/SINGING.md](docs/SINGING.md) §11, and the limits that are known in §12.

For checking by hand there is a hidden page, `/#/voice-check`: one sung exercise in the real
player, with the result on the page. It exists only on a device where this was run in the
browser console (and the app reloaded):

```js
localStorage.setItem('gt.voice', '1')
```

`localStorage.removeItem('gt.voice')` takes the page away again. The key does nothing else.

## How to use it

1. **Settings** – choose your input (audio interface or microphone) and run *Calibrate* once
   with the speakers/headphones you practise with.
2. **Today** – pick your goals and daily minutes, take the placement test (or start as a
   beginner), then do the session the coach lays out. One block a day keeps the streak.
   Ear-training blocks play a reference note and listen for you to find it on the guitar.
3. **Songs → Add song** – pick the recording, then the chart source. Fix the title/artist, pick
   the track for Guitar Pro/MIDI files, set a chart offset if the recording has a count-in.
4. **Play** – start at the suggested level. 90 %+ accuracy unlocks a "level up" suggestion;
   under 60 % the game suggests an easier level or a slower speed. Turn on *Loop* to drill a
   bar range (or the weakest bars of your last run) with automatic speed steps.
5. **Settings → Your data** – export a JSON backup of your training history, import one on
   another device, or reset the coach (guitar, singing, or both). A backup made by this
   version needs this version to read it: an older copy of the app says "Unsupported training
   data version" and changes nothing until it is updated.
6. **Progress / Tuner / Metronome** – available any time from the sidebar.

Plug the guitar in through an audio interface for the cleanest detection; a laptop microphone
works for acoustic and clean tones. Distorted tones: lower *Detection sensitivity* in Settings.
Use headphones when scoring a real recording: a speaker next to the microphone would score
the song itself. For its own songs and drills the app plays only the click track while the
microphone listens (the speaker icon brings the guitar part back for listening). If the
microphone hears the guitar part during the count-in, the run is shown as "did not count"
and nothing is saved.

## Built on open source

All dependencies are permissively licensed (MIT / Apache-2.0 / MPL-2.0). The research behind
the choices, including projects we deliberately do not depend on, is in
[docs/OPEN_SOURCE_LANDSCAPE.md](docs/OPEN_SOURCE_LANDSCAPE.md).

| Piece | Library |
|---|---|
| Guitar Pro / MusicXML parsing, tab model | [alphaTab] (MPL-2.0) |
| Audio → notes | [Basic Pitch] (Apache-2.0) on TensorFlow.js |
| MIDI parsing | [@tonejs/midi] (MIT) |
| Music theory | [tonal] (MIT) |
| Local storage | [Dexie] (Apache-2.0) |
| The guitar you hear | recordings of a steel-string guitar from the [University of Iowa Musical Instrument Samples], as edited in [tonejs-instruments] (CC BY 3.0) |
| Pitch detection, metronome, difficulty, highway, scoring | our own code (MIT) |

[alphaTab]: https://github.com/coderline/alphaTab
[Basic Pitch]: https://github.com/spotify/basic-pitch-ts
[@tonejs/midi]: https://github.com/Tonejs/Midi
[tonal]: https://github.com/tonaljs/tonal
[Dexie]: https://dexie.org
[University of Iowa Musical Instrument Samples]: http://theremin.music.uiowa.edu/
[tonejs-instruments]: https://github.com/nbrosowsky/tonejs-instruments

## Where it's going

See [docs/ROADMAP.md](docs/ROADMAP.md); the Coach's remaining phases are in
[docs/ADAPTIVE_TRAINING.md](docs/ADAPTIVE_TRAINING.md) §13.

## Architecture

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Short version: Vite + React + TypeScript
PWA; one `AudioContext`; an AudioWorklet posts pitch frames; every chart source converts
into one `Chart` model; difficulty levels are derived deterministically; IndexedDB holds
songs, charts and scores. A chart that says it is sung gets a voice tracker and pitch lanes
in place of the guitar tracker and the highway; how the two instruments share the app is in
the same document, and the singing side in full in [docs/SINGING.md](docs/SINGING.md).

## Browser support

Safari on iOS 16.4+ (17+ recommended for mic + speaker handling), Chrome on Android, and
Chrome/Edge, Firefox, Safari 16.4+ on desktop. AudioWorklet, `OfflineAudioContext`, Web
Workers and IndexedDB are required. See [docs/IOS.md](docs/IOS.md) for phone specifics.

## Contributing

Issues and pull requests are welcome. Good first areas: section looping, tab view, beat-grid
editing, chord detection, translations. Please keep new dependencies permissively licensed and
never commit copyrighted audio or tabs.

## License

MIT – see [LICENSE](LICENSE). Bundled model weights for Basic Pitch are Apache-2.0
(`public/models/basic-pitch/LICENSE`). The guitar samples are CC BY 3.0
(`public/samples/CREDITS.txt` names the source and the changes made).
