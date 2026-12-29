# Roadmap

## Done (v0.1)

- Chromatic tuner with per-string targets, custom tunings, adjustable A4
- Metronome: 30–300 bpm, time signatures, subdivisions, accents, tap tempo
- Song library in IndexedDB; import audio + Guitar Pro / MusicXML / MIDI chart
- Audio-only import with on-device AI transcription (Basic Pitch) + tempo estimation
- Six generated difficulty levels per song (note thinning + chord reduction)
- Scrolling note highway with real-time pitch scoring, streaks, speed control,
  count-in, results and per-level best scores
- Latency calibration that measures down the same path a song takes (media element out,
  microphone in), so the number is the one scoring needs
- The app's own guitar is a recorded steel-string guitar (37 sampled notes, CC BY 3.0);
  bundled songs, drill guides, the demo riff and ear-training notes are rendered from it
- iPhone-ready PWA: install banner, offline service worker, iOS audio unlock and
  audio session handling, wake lock, phone layout; Capacitor config for a native build
- Coach (Phases 0–3 of ADAPTIVE_TRAINING.md): Today page with planned sessions,
  generated exercises with a click track and a guitar guide, learner model and progress page,
  placement / checkpoint / monthly skill checks, recommendations, plateau detection,
  dedicated legato / slide / bend / ear-training drills, milestones, training data
  export and import, home-screen badge
- Scoring from spectral peaks: a note or chord is hit when its own harmonics rise and
  is timed from the stroke; whole chords are judged (which strings were struck, and
  that it was not another chord); bends are judged on the reached pitch
- A virtual player proves the scoring: recordings of a real guitar go through the
  analyser and tracker the app uses, for every lesson, bundled song and exercise, in
  a dozen listening conditions (`scoring.sim.test.ts`, `scoring.patterns.sim.test.ts`,
  the opt-in `scoring.matrix.test.ts`); a virtual student plays calibration, a lesson
  and three songs through the real app in a browser (`npm run test:student`)
- Section practice in the song player: loop a bar range (or the weakest bars of the last
  run) with automatic speed steps
- Safari / iOS code audit with a device checklist (`SAFARI_AUDIT.md`)
- First steps for real beginners: tier-0 open-string and first-fret drills, a
  planner mode that keeps new learners on tier 0–1 with a slowed sparse song, and
  "Listen first" on every drill with a guide track
- Zero-to-first-song path (`BEGINNER_EXPERIENCE.md`): Start Here wizard with mic check
  and guided tuning, a ten-lesson First steps course with illustrated cards, bundled
  public-domain songs played by the app's guitar, finger numbers and string names on the
  note lane, left-handed mirroring, and plain-language copy throughout

## Singing

**Status:** released. The singing side shows on every device: `VOICE_RELEASED` in `src/app/features.ts` is `true`. "What the release changed" below is the record of that step.

What is in it (`SINGING.md` has the detail):

- One app, two instruments: a "Guitar | Singing" switch, a line on the first screen of the
  set-up for someone who came to sing, a second profile, and one plan a day for each. Guitar
  data is not rewritten; a backup holds both, says which song each of its rows meant, and
  carries what the bundled songs remembered.
- Scoring for a voice: the share of each note sung inside a band of cents, in any octave,
  with the app's own starting notes never credited. Proven with a computed singer through
  the app's analyser (in tune, flat, sharp, another octave, vibrato, late, quiet, one held
  note, nobody singing, the app's own tracks alone), not with a person.
- A range finder (a hum and four slides, under a minute), and every exercise and song
  placed in the singer's own easy notes.
- Twelve singing skills with generated call-and-answer exercises. Skills where slower is
  not easier keep one tempo and climb a ladder of steps.
- Ten songs to sing at six levels, arranged for the singer's key and rendered when opened,
  in the worker; nothing is stored per key.
- A ten-lesson First steps course for singing, the Coach's daily plan, a weekly check,
  progress and settings for a singer.
- A browser proof (`npm run test:singer`): one sung exercise in the real player, sung in
  tune, flat and not at all, with and without the app's own sound in the microphone; and a
  walk through the whole singing side in ten parts, each on a fresh device: the first
  screen, the set-up, the first three lessons, a day's plan, a song, the weekly check, a
  backup with a reset and a restore, and back to the guitar with every guitar row unchanged.

Left out on purpose:

- A rhythm skill (the voice tracker reports no spread of note onsets), a scored hum and a
  breath-flow skill (no pitch, and level is weak evidence), finding the note from chords
  (no chords play under exercises), louder and softer, and a skill that widens the range.
- A 5-minute day. A voice is always warmed up first, so the shortest singing day is 10
  minutes.
- A starting check and a monthly check. Singing has the weekly one.
- Slowing a song down. A sung song has one speed; its levels withdraw help instead.
- Any automatic widening of the range, and any guess from sex or age.

Known limits:

- No real voice and no real phone has been through it. The singer in the tests is a model:
  vocal fry, a break into the light voice, subharmonics and children's voices are not in
  it. The clarity gate and the shares may need retuning from real recordings.
- The pitch detector's window is 2048 samples at every sample rate. Through a wireless
  headset's microphone (16 kHz) that is 128 ms: a low voice with a wide vibrato is counted
  but not clean, a singer steadily 60 cents off on quick notes is given up to 4 notes in
  18, and the count-in check can miss a faint speaker (the second check still catches it).
- A sung song's sound is made in the worker; its arrangement is made on the page, and
  without a worker, or once it has failed, everything is. On a slow phone the page does
  not answer for that moment.
- A new person is not asked what they came to learn on a screen of its own: the app opens
  on the guitar set-up, whose first screen has one line for a person who came to sing.
- A backup made by this version is refused by a copy of the app from before singing
  ("Unsupported training data version"); nothing is changed, and updating that copy is the
  cure.
- The ten tunes were written from memory by two engineers, one after the other, and
  compared with the guitar bundle where a tune is shared. No score library could be
  reached, so none is checked against a published score.
- Nobody has listened to the guide voice or to the level of the chords under it.
- The browser walk sings with a computed voice in Chromium. It shows that the screens hold
  together, not how they feel on a phone.

What the release changed (the record of the step, for whoever takes it back or repeats it for another side):

- `VOICE_RELEASED` in `src/app/features.ts` became `true`. Nothing else in the app had to
  change for the side to show: every door asks `voiceEnabled()`.
- The first screen of the guitar set-up got its line to singing, and a device that only
  sings got the way back from it. Before, a new person was never asked, and a singer who
  tapped "Guitar" could only leave through "Skip setup".
- The cases that pin the flag change with it: the block "the voice side is released" in
  `src/training/instruments.test.ts`, and the one case of the fixture writer
  (`src/features/play/voice/e2eVoiceFixtures.test.ts`) that reads the flag from the
  source and holds that the release alone does not open the hidden page. The test files that say what the screens do with the side
  on and off switch it by hand, so they hold whatever the flag says
  (`wizardState.test.ts`, `songs.test.ts`, `dataSection.test.ts`,
  `importConfirm.test.ts`). In the browser, the part `first-screen` of `e2e/singer.mjs`
  opens a new device without the key and finds the line to singing on it: with the
  flag set back, that part fails.
- The hidden page `/voice-check` stayed hidden: it is registered by the stored key
  (`voicePreviewKey()`), not by the release, so the check of `e2e/singer.mjs` that the page
  does not exist without the key holds as it did. Its seeded learners refuse a device
  that has a learner.
- The documents that said "hidden", "preview" or "not released" were rewritten: `README.md`,
  `SINGING.md`, `ARCHITECTURE.md`, `IOS.md`, `BEGINNER_EXPERIENCE.md` and this file. The
  descriptions in `index.html` and the manifest already said guitar and singing.
- Run on a private build with the flag true: the smoke test on desktop and as an iPhone 15,
  the virtual student, and the virtual singer.

Next for singing:

1. **The device checks** in `SINGING.md` §11, with a real voice on a real phone, and
   recordings of real singers to retune the gates from.
2. **A first screen that asks** "What would you like to learn?" with two equal choices, in
   place of the line on the guitar set-up.
3. **A shorter detector window at low sample rates** (1024 samples with a hop of 256 at
   24 kHz and below, with `VOICE.hopSamples` and `VOICE.windowCentreSamples` following).
   It changes the guitar's detector as well and needs a real headset to judge.
4. **The tunes against a score**, and the guide voice by ear.
5. **Small leftovers from the review**, none of which blocks a singer: on Progress the streak
   tile counts runs only, so the day after "My voice is tired" it shows 1 where Today's streak
   holds; the guide switch in the Player header is 40 by 32 px, under the 44 px of the other
   singing controls; on a phone held sideways the guitar's lesson card and "did not count"
   card can still be cut off at the top (the singer's cards scroll); at 320 px the guitar's
   Progress tiles and lesson header still cut long text.
6. The skills left out above, once the tracker can measure what they need.

## Next

1. **Tab view** – render the real tablature with alphaTab under/instead of the
   highway, with a synced cursor; print/export.
2. **Better transcription** – stem separation in the browser with
   [demucs-rs](https://github.com/nikhilunni/demucs-rs) (WebGPU) before Basic Pitch;
   let the user choose the guitar stem; optional isolated-guitar playback mix.
3. **Beat grid editing** – tap-to-set tempo/offset for transcribed songs; manual
   nudge of chart offset for tabs that do not line up with the recording.
4. **Practice stats** – per-song history, accuracy by section, calendar view.
5. **Reminders** – optional Web Push through a tiny relay (iOS 16.4+ installed apps);
   the only Phase 3 item deferred, because it needs a server.
6. **Open chart interchange** – import/export the CC0 `feedpak` format and plain JSON.
7. **Native builds** – finish the Capacitor iOS wrapper (background audio session,
   Files integration, TestFlight); Tauri for desktop with ASIO/low-latency drivers.
8. **Ear training depth** – intervals and chord quality recognition on top of pitch
   matching; vibrato depth/rate measurement for `lead.vibrato`.

## Known limitations

The limits of the singing side are listed under "Singing" above; these are the guitar's
and the app's.

- Transcription of full mixes is rough; the model works best on exposed guitar.
  Stem separation is the planned fix.
- Scoring is proven in simulation on everything the ten lessons and the bundled songs
  ask for, and on every exercise at the tempo it starts at. At speed it is not all there
  yet. Measured on the recorded guitar, played exactly as written: a strum pattern at its
  target tempo (120 bpm) reads 23 of 24 strums in a quiet room but 16 of 24 through the
  phone-microphone model; power chords at 140 bpm read 30 of 32 (28 through the phone
  model, 21 played very quietly); let-ring arpeggios and fast runs across ringing strings
  lose a note or two in thirty. Strumming the open strings with no finger down still
  passes as E minor on some strums (90 in 1000 over all chord material; it was 361). The
  cases the tracker does not meet are kept in the tests as expected failures (the lists
  in `scoring.patterns.sim.test.ts` and `scoring.chords.sim.test.ts`), not hidden.
- The virtual player strums up-strokes like down-strokes (low string first) and ignores
  palm muting, so real up-strokes and muted power chords are untested.
- A hammer-on or pull-off is scored as a note; whether it was picked is not checked.
- Vibrato is scored as a held note; its depth and rate are not measured yet.
- Safari needs a user gesture before audio starts (the Play button provides it).
- iOS behaviour has been verified under Chromium emulation and by code audit only; see
  the device checklist in `SAFARI_AUDIT.md`.
