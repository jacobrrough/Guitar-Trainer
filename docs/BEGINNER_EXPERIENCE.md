# Beginner experience: how the established apps do it, and what we change

Purpose of the app: take someone who has never touched a guitar to playing songs. This
document compares how Yousician, Simply Guitar, Fender Play, Rocksmith+, JustinGuitar and
Guitar Tricks handle the first hours and weeks, audits our own first-run experience, and
proposes a concrete "zero to first song" path. §4 describes the second beginner course,
which does the same for someone who has never sung.

Sources: official course pages, help centres and long-form reviews reached through web
search (the development sandbox cannot open arbitrary pages, so details are from search
summaries of those pages and are marked where thin). Links at the end.

---

## 1. What the established apps do with a complete novice

### 1.1 The first ten minutes

| | Setup questions | First interactive step | What happens before any music theory |
|---|---|---|---|
| **Yousician** | instrument, skill level, genre | tuner (the app listens through the mic) | a teacher video shows how to hold the guitar and how to tune; as soon as the 6th string is in tune you play it in a first "song" |
| **Simply Guitar** | own a guitar? which type? can you tune? know chords? goal, genre, the song you want to play; choose a Lead path or a Chords path | tuning, in a "Simplified" tuner where you tap the string you are tuning | intro video: what you need, how to hold it, tuning, string names; the first chord (E minor) in the first lesson |
| **Fender Play** | instrument (acoustic / electric / bass / uke), genre, then a path you can change later | "Guitar 101: First Things Fast", about 20 minutes: get familiar with the guitar, tune, play first notes | first riff (fretting single notes), then E minor and two easy chords, then a song made of them |
| **Rocksmith+** | instrument, strumming hand (left-handed), guitar type, where to start if you already play | tuning and a "can the app hear you" check, about 15 minutes of setup | one-minute tutorial videos (hold the guitar, strum, read the note highway), then open strings |
| **JustinGuitar** | none (free site / app), grades instead | Grade 1 Module 0: anatomy, holding, tuning, string names, how to practise | Module 1: A and D chords, one-minute changes, your first two-chord songs; a written 20-minute practice routine per module |
| **Guitar Tricks** | none | Guitar Fundamentals 1 | parts, tuning, holding, open chords, simple melodies (Ode to Joy), 4/4 and 3/4 strumming |

### 1.2 How they reach a song

- **Something recognisable within the first session.** Fender advertises a first riff in
  about 20 minutes; Yousician plays the first "song" the moment one string is tuned;
  Simply opens its song library after the second lesson; Justin's Module 1 ends with
  two-chord songs.
- **Songs are built from exactly what was just learned**: one-string riffs after first
  notes, two-chord songs after the first two chords. Nothing in a song is new.
- **Chords come early**, not after weeks of single notes: E minor in lesson one (Simply,
  Fender, Yousician), or A and D with timed changes (Justin). Changes are drilled with a
  clock ("one-minute changes", a target of roughly 30 changes a minute before moving on).
- **Melodies for first notes** are public-domain tunes (Ode to Joy, Jingle Bells) or
  famous one-string riffs (Smoke on the Water, Seven Nation Army).

### 1.3 Lesson shape

- **Learn, try, play.** Every lesson is a short demonstration (one-minute videos in
  Rocksmith+, 1–3 minute chord videos in Fender), then the learner tries it, then a
  practice track or song.
- **Short.** Chord and skill lessons 1–5 minutes, riffs 3–5, songs 8–10 (Fender). Justin's
  routine is 3 + 2 + 1 + 1 + 10 minutes.
- **The app plays it first** and listens while you play; feedback is immediate, per note or
  per chord, with stars or percentages at the end and gentle gating ("not yet, try again").
- **Difficulty is adjustable per song** (Rocksmith's dynamic difficulty from a few notes
  per bar to the full part) and the learner may skip ahead if the basics are too easy.
- **Visible structure and milestones**: Levels 1–5 beginner, Grades and Modules, "songs you
  can play now", streaks.

### 1.4 How they explain the physical part

Holding the guitar on the right leg, the pick grip (thumb and side of the index, a few
millimetres showing), fingertip just behind the fret, thumb behind the neck, how hard to
press, why it buzzes, why fingertips hurt and that it passes, which way to turn a tuning
peg, what the string names are and a mnemonic for them. All of it is told with a picture
or a video before the first attempt, and repeated as tips when the app hears a problem.

### 1.5 Patterns worth copying

1. A setup wizard that asks what matters: played before, acoustic or electric, left-handed,
   minutes per day, and, for motivation, a song you would like to play.
2. Tuning as the first interactive step, with a "can the app hear you" check.
3. A first recognisable tune within 20–30 minutes, built only from what was shown.
4. Chords in week one with timed changes and two-chord songs.
5. Learn, try, play: show it, let them try it with the guide playing, then play the song.
6. One- to five-minute lessons; ten-minute days are fine at the start.
7. Plain words. No numbers without meaning.
8. Pictures of hands: holding, pick, fretting, chord boxes with finger numbers.
9. Songs as the unit of progress ("you can now play 3 songs").
10. Mistakes handled with a specific tip, not a score.

---

## 2. Where we stand today

What exists: a tuner, a metronome, a note highway with mic scoring, six auto-generated
difficulty levels per song, a Coach with 27 skills and 15 drill generators including the
new tier-0 open-strings and first-frets drills, a first-steps planner mode, "Listen first",
milestones and a demo riff. What a complete novice meets, in order:

### 2.1 The first screen

The first thing a new player sees is the setup card: goals, daily minutes, a warning badge
"Not calibrated" with "Calibrating your latency first (Settings) makes test results
reliable", and a primary button "Take the placement test (~6 min)". The calibration dialog
then asks them to "strum a muted string exactly on each click". Nothing says how to hold
the guitar, which string is which, whether they play left-handed, where to put the phone,
or that the microphone is how they get scored. The install banner appears before the app
has shown any value.

### 2.2 Tuner

Six buttons labelled E A D G B E (two of them "E"), a readout like "-23 cents · 82.4 Hz ·
target 82.4 Hz", and "Green means within ±5 cents". Nothing says "pluck the thickest
string first", nothing says which way to turn the peg; "tune down/up" is ambiguous.

### 2.3 The daily session

Block titles read "Open strings on the beat · 50 bpm" and "Skill check: placement"; the
"Why this?" panel says things like "Rated 18 (novice), top priority for your goals; never
practised". Results show "Rating 12 → 18", "Rep 2 of 4", "Next rep at 55 bpm",
"timing: +40 ms (late)", "Low-confidence result: low coverage". Only the tier-0 and tier-1
tips give any physical how-to, and they use "bridge", "fret wire" and "picking hand"
without a picture.

### 2.4 The play screen

Lanes show fret numbers (or note names) with a note letter at the left edge. There are no
finger numbers, no string numbers, no fretboard or chord diagram anywhere (`music/chords.ts`
holds the shapes as data; nothing draws them), and no left-handed mode. A miss is a grey
pill saying "Miss"; the end screen is stars plus a score. The on-screen hint talks about
"the highway" and "R to restart".

### 2.5 Songs and progress

One bundled song, a synthesised demo riff. Everything else needs the player's own audio
file plus a Guitar Pro, MusicXML or MIDI chart, or an AI transcription. The Progress page
speaks of ratings, "T1", "mastered / solid / total", "provisional" and "rusty".

### 2.6 The fifteen worst blockers, smallest fix first

| # | Where | What a novice meets | Smallest fix |
|---|---|---|---|
| 1 | Setup card | "Take the placement test" is the primary action | Make "I'm new to guitar" primary; hide the test behind "I've played before" |
| 2 | Setup card | "Not calibrated" warning and latency talk | Remove from first run; default the latency, ask later only if scores look off |
| 3 | Calibration | "strum a muted string" | Done: "rest your fingers lightly across the strings", live level bar and hit dots, result in plain words |
| 4 | Missing | No meet-your-guitar step | A short pre-flight: hold it, pick grip, string names, left-handed, phone placement |
| 5 | Tuner | Two buttons both say "E" | "6 (thickest) E … 1 (thinnest) E" and "pluck the thickest string first" |
| 6 | Tuner | cents and Hz | Big "Too low, tighten" / "Too high, loosen"; numbers behind a toggle |
| 7 | Tuner | "tune down/up" | "loosen a little" / "tighten a little" |
| 8 | Skill tips | "bridge", "fret wire", "picking hand" | Anatomy picture; "right hand (if right-handed)"; "about 3 mm of tip" |
| 9 | Today | "· 50 bpm", "73% accuracy" | "slowly, with the clicks"; "5 of 8 notes right" |
| 10 | Block result | "Rating 12 → 18", "Low-confidence result" | "You hit 6 of 8 notes. Try again?"; no rating row for beginners |
| 11 | Rep card | "Rep 2 of 4", "+40 ms (late)", "Next rep at 55 bpm" | "Round 2 of 4", "a little behind the click", "a bit faster next time" |
| 12 | Why this? | planner prose about ratings and priority | "An easy first exercise to get your fingers used to the strings" |
| 13 | Player | "highway", "R to restart", icon-only mic | "note lane"; a visible "tap the mic to get scored" |
| 14 | Highway | fret number only | Finger numbers 1–4 on notes for first-steps content; "6th string, fret 3" wording |
| 15 | Library | import audio + chart files | Bundle public-domain tunes with synthesised backing; make importing "advanced" |

### 2.7 Words to retire from beginner-facing screens

Rating, tier/T1, provisional, rusty, Elo, placement test, calibrate latency, detection
sensitivity, clarity, octave tolerance, reference pitch A4 = 440 Hz, chart offset, bpm
(without explanation), accuracy/perfect/good/missed as the only feedback, rep, highway
look-ahead, Level 1–5/Full, weak bars, cents/Hz, chromatic/auto string, guide notes, skill
check/second skill/focus/review as block names. Replacements are in §3.

### 2.8 The three structural gaps

1. **No day-zero basics**: posture, left/right-handed, anatomy with numbered and named
   strings, pick grip, acoustic vs electric and phone placement, and a guided first tune-up
   with a plain verdict, before any session.
2. **No visual instruction for physical actions**: no fretboard or chord diagram component
   and no finger numbers, so fret numbers cannot be translated to the neck.
3. **No beginner song path**: no graded set of recognisable bundled tunes with backing, and
   feedback that is a score rather than a next step.

---

## 3. The proposal: "First steps", zero to first song

Status: §3.2 (Start Here wizard with mic check and guided tuning), §3.3 (the ten
lessons with bundled songs) and the §3.4 engine and UI changes are implemented; see
`src/features/onboarding`, `src/lessons`, `src/features/lessons`, `src/songs`,
`src/components/diagrams` and the tuner's guided mode. Hardware testing is still open.
The latency calibration ("Sync your sound") was rebuilt after the first phone report: onsets
are judged against the room's noise floor instead of a fixed loudness, the earliest sound after
each click counts (on a phone speaker that is the click's own echo, a valid loopback
measurement), the dialog shows a level bar and per-click hit dots, the result is in plain words,
and Today and the tests open it directly via `/settings?calibrate=1`.

### 3.1 Principles

- **Songs are the goal and the reward.** Every lesson ends in something that sounds like
  music, built only from what the lesson taught.
- **Nothing before it is needed.** No placement test, no goals screen, no numbers until the
  learner has played a tune.
- **Show, try, play.** Each lesson is a card with a picture and three sentences, a drill
  with the guide playing first, then a song.
- **Plain language.** "Level 1: First notes", "You hit 6 of 8", "Press closer to the fret".
  Ratings, tiers and reliability stay in the engine.
- **Ten minutes a day is a win.** Default 10 minutes for new players.

### 3.2 First launch: the Start Here wizard (replaces the setup card for new players)

1. "Have you played guitar before?" Never / A little / Yes. "Yes" leads to today's setup
   with the placement test; the other two start First steps (with "A little" allowed to
   skip lessons it already knows).
2. "Which guitar?" Acoustic / Electric (sets tuner hints and mic advice). "Which hand
   strums?" Right / Left (mirrors the highway and every diagram).
3. "How long each day?" 10 / 15 / 20 minutes, default 10.
4. "Pick a song to aim for." A list of what the first course leads to (public-domain
   tunes we ship), so the first weeks have a target.
5. Phone setup: where to put the phone, why headphones help, allow the microphone, play
   any string and watch the meter move ("we can hear you").
6. Guided tuning: string by string, lowest first, big arrow saying tighten or loosen,
   a tick per string, the string's name and a mnemonic. Then straight into lesson 1.

### 3.3 The First steps course

Each lesson = **Learn** (illustrated card, three or four sentences, what can go wrong) →
**Try** (one short drill, guide plays first, mic scores) → **Play** (a tune or groove).
Three to five minutes per step; a lesson is one day for a ten-minute player.

| # | Lesson | Learn | Try (drill) | Play |
|---|---|---|---|---|
| 1 | Hold it, pick it | sitting position, pick grip, resting the hand, string names | open strings on the beat, one string then two | a two-string groove over drums |
| 2 | In tune | why tuning matters, which way to turn, how a tuner reads | guided tuning (all six strings) | the open-string groove again, now in tune |
| 3 | First frets | fingertip behind the fret, thumb behind the neck, how hard to press, buzzing | first frets 0–3 on the high E, half notes | **Ode to Joy**, first phrase, on the E and B strings |
| 4 | Crossing strings | aiming the pick, muting the string you left | open strings across all six, then two-string melodies | **Happy Birthday** or **Twinkle Twinkle** on two strings |
| 5 | Your first chord: E minor | the chord box, finger numbers, strum down slowly, check each string rings | strum E minor on the beat (chroma scoring) | a one-chord groove |
| 6 | Second chord: A minor, and changing | anchor finger, one-minute changes with a counter | Em ↔ Am changes, timed | a two-chord song (traditional, e.g. a minor-key folk tune) |
| 7 | D and A | moving a shape, the thinnest strings, strumming only the strings you need | D ↔ A changes | **Tom Dooley**-style two-chord song (G and D7 or A and D) |
| 8 | G and C, three-chord songs | the big stretch, fingertip arches | G ↔ C ↔ D changes | **Amazing Grace**, **When the Saints Go Marching In** |
| 9 | Rhythm | down-up strumming, counting, the metronome | strum patterns | the same songs with a pattern |
| 10 | Your first riff | a famous-sounding one-string riff written for the course | first riff at 60 bpm, speeding up | play it over drums, then **graduate** to the Coach's daily sessions |

After lesson 10 the Coach takes over with the existing skill graph; the first-steps skills
feed its ratings from the start, so the placement test is never needed for this path.

Songs ship as built-in, synthesised charts (public-domain melodies and traditional songs
only, rendered with the same engine as the demo): a backing with drums and the guide part,
six difficulty levels, and the "Guide notes" switch. Song pages show chord boxes above the
highway while a chord is coming.

### 3.4 Changes to the engine and UI this needs

- **Lesson content model**: lesson cards (title, illustration id, three sentences, common
  mistakes), the ordered course, and a course progress record per learner.
- **Illustrations**: a small SVG set rendered in code: sitting position, pick grip, fretting
  hand, parts of the guitar, string names, chord boxes with finger numbers, fretboard
  "where to put your finger" for the next note.
- **Highway for novices**: string names on the lanes, finger numbers on notes (chart notes
  gain an optional `finger`), slower scroll and bigger notes while in First steps,
  left-handed mirroring, a chord box shown ahead of each chord.
- **Guided tuner mode** on top of the existing tuner: string sequence, tighten/loosen arrow,
  success ticks, mnemonic.
- **Mic check** step and plain microphone advice (headphones, phone placement, speaker
  mode) in the wizard.
- **Plain-language pass** over every string a learner sees: block names, "Why this?",
  results, low-confidence notes, settings labels; an "Advanced" fold for the technical
  controls (latency, sensitivity, octave tolerance).
- **Feedback tips**: when accuracy is low the result says what to try (closer to the fret,
  let it ring, slower), chosen from the lesson's "common mistakes".
- **Timed chord changes** drill with a visible counter and a target.
- **Songs you can play now** list on Today and Progress, filled as lessons complete.
- **Default 10 minutes** and a "Quick 5" that always exists for First steps.

### 3.5 Priorities

1. Start Here wizard with mic check and guided tuning; plain-language pass; left-handed
   mirroring. (Removes the blockers that stop a novice before any music.)
2. Lessons 1–4 with cards, illustrations, finger numbers and the first two public-domain
   tunes. (Gets a never-played person to Ode to Joy in a few days.)
3. Chords: lessons 5–8, chord boxes on the highway, timed changes, two- and three-chord
   traditional songs. (Gets them to "I can play songs".)
4. Rhythm, the first riff, graduation into the Coach, the "songs you can play" list.

---

## 4. The second course: First steps for singing

Status: implemented and released; the singing side shows on every device (see
`SINGING.md`). The course is
`src/lessons/voiceCourse.ts`; it runs on the same lesson engine, the same lesson screens
and the same progress table as the guitar course of §3. It has been sung by a computed
singer in simulation (every round and every lesson song, in the two starting ranges). No
person has taken it, and no phone has run it.

### 4.1 Principles

The principles of §3.1 hold unchanged: songs are the goal, nothing before it is needed,
show, try, play (here: sing), plain language, ten minutes a day is a win. A voice adds
four, because the instrument is the learner's own body and many beginners are shy of it:

- **Nobody is listening.** The first lesson says so before a note is sung, and that
  cracks and wobbles are normal.
- **Never louder, never higher than easy.** When the app cannot hear, it asks for the
  phone to come closer, never for more voice. Nothing is ever asked outside the learner's
  own easy notes.
- **It should never hurt.** A stop line is on the range screens and on Today, every
  exercise has rests built in, and "My voice is tired" ends the day without a penalty.
- **Any octave counts.** A low voice sings a high tune an octave down and is told that
  this counts.

### 4.2 First launch: the singing set-up

A new person opens the app on the guitar set-up of §3.2. Its first screen has one line
under the three answers for someone who came to sing, "I am here to sing"; one tap opens
the singing set-up, and nothing of a guitar learner is written on the way. (Where a
singer is already set up on the device the line reads "Not now, back to singing" and
leads back to their day.) The first screen of the singing set-up has the twin, "Not now,
back to guitar". A first screen that asks "What would you like to learn?" with two equal
choices would be the fuller answer and is not built.

The Start Here wizard of §3.2 with a singer's questions (`/start?instrument=voice`):

1. "Have you sung before?" Never / A little / Yes, often. "Yes, often" goes straight to
   daily practice; the other two start First steps. There is no starting test for a voice.
2. "How long each day?" 10 / 20 / 30 minutes.
3. Phone and sound: stand or sit about a forearm from the phone in a quiet room; "Are you
   wearing headphones?"; say or hum anything and watch the bar move; an optional sound
   sync.
4. Your easy notes: hum one note, slide down twice and up twice, under a minute, every
   step skippable. Skipped altogether, the learner picks "Lower voice" or "Higher voice"
   by ear. The app never guesses from sex or age.
5. "Pick a song to aim for": Ode to Joy, When the Saints or Mary Had a Little Lamb, the
   three course songs that fit every voice.

There is nothing to tune and no hand to choose. "Not now, back to guitar" on the first
screen leaves without writing anything.

### 4.3 The course

Each lesson = **Learn** (two or three cards, seven of them with a drawing, each with an
"If … then …" for what can go wrong) →
**Try** (one short round, the app sings first, the microphone scores) → **Sing** (a
song). Four to six minutes a lesson. The first two lessons have a tool where the others
have a round, and nothing in a tool is scored.

| # | Lesson | Learn | Try | Sing |
|---|---|---|---|---|
| 1 | Meet your voice | singing is speaking, held longer; you and your phone; it should never hurt | your easy notes, to keep or to find again (the range finder only for a singer who has none) | |
| 2 | Meet the note | listen, hear it inside, then sing; under or over the note; high voice, low voice, same note | "Meet the note": hear a note and find it with your voice, three times, unscored | |
| 3 | Match a note | reading the screen; my turn, your turn; breathe in the gap | four notes close to the easy note, each sung back and held | **Hot Cross Buns**, echoing each line on "la" |
| 4 | Step up, step down | next-door notes 1, 2, 3; keep the air going on the way down | 1-2-3-2-1 after the app | Hot Cross Buns, echoing two lines at a time |
| 5 | Sing the words | the open sound carries the note; breathe at the marks; every line has its starting note | echo a tune of three notes, hidden until sung | Hot Cross Buns, the whole tune with its words |
| 6 | Five notes | up five and back; lighter at the top; a little higher, then back down | five notes up and back on one breath | **Mary Had a Little Lamb**, echoing each line |
| 7 | Hold it steady | breathe low and quiet; steady air, not more air; feeling dizzy? stop and breathe | hold a note for four beats | Mary Had a Little Lamb, the whole tune |
| 8 | Small jumps | skipping a note; hear the landing note first; land on it, without sliding | 1-3-5-3-1 from the first note alone | **Ode to Joy**, echoing two lines at a time |
| 9 | Sliding higher, staying easy | the slide; cracks are normal; stop while it is easy | a small slide up and back, then "How did the slides feel?" | **When the Saints**, echoing two lines at a time |
| 10 | A whole song, start to finish | one note to start, then it is yours; headphones let you hear the guitar; what daily practice looks like | wider notes to match, as a warm-up | the goal song, whole, from one starting note, then **graduate** |

Songs open as the lessons finish: Hot Cross Buns after lesson 4, Mary Had a Little Lamb
after 5, Ode to Joy after 6, Go Tell Aunt Rhody after 7, When the Saints and London
Bridge after 8, Jingle Bells and Twinkle, Twinkle after 9. Amazing Grace and Happy
Birthday wait for the end of the course and for the skills they need. A song wider than
the learner's easy notes is listed under "Comes later", with a kind line.

After lesson 10 the Coach takes over with the twelve singing skills, as it does for the
guitar. The lesson rounds are the skills' own exercises, so they feed the ratings from
the start. A singer can leave the course at any time ("Sung before? Skip the course and
go to daily sessions"); the lessons stay.

### 4.4 What this needed beyond the guitar course

- **A range instead of a tuning.** The range finder, the "My voice" page, and every
  exercise and song placed inside the learner's easy notes when it is built.
- **Pitch lanes instead of the note lane.** Height is pitch; each note is a bar as long
  as it lasts; a dot shows the voice; the sung part of a bar fills in. The syllable, "la"
  or the note's number stands under each bar, and a breath mark before each line.
- **Tools as lesson steps.** The range finder and "Meet the note" stand where a practice
  round stands, as the guided tuner does in guitar lesson 2.
- **Songs by withdrawing help, not by thinning notes.** Six levels: echo each line, echo
  two lines, the whole tune, in tune, hold the long notes, performance. A song is never
  slowed down.
- **The guide for headphones only.** On a bare phone the learner sings to a click and a
  starting note, and the app's guide voice only sings its own turn. With headphones it
  sings along and a song gets its chords.
- **Seven drawings** for the cards: posture, breath, phone, mouth, the pitch ladder, the
  pitch lanes, the slide.

### 4.5 What a singing beginner reads

"You were on the note for 5 of 8 notes." and at most one tip: "A little under the note.
Think a bit higher and try again.", "We could not hear you there. Move the phone a little
closer.", "You sang it an octave lower. That counts." No cents, no ratings, no timing
line, no stars on a song. A missed note is a dimmed bar with a small arrow to where the
note is; no word is flashed for it. Tests hold the copy of the course, the cards, the
tools and the result lines to a list of words it never uses (among them wrong, failed,
tone deaf, louder, push and belt).

---

## 5. Links

Yousician: <https://support.yousician.com/hc/en-us/articles/204738362-Get-started-with-Yousician-guitar>,
<https://yousician.com/blog/learn-to-play-guitar>, <https://yousician.com/blog/how-to-play-guitar>,
<https://www.techradar.com/computing/websites-apps/homescreen-heroes-yousician>.
Simply Guitar: <https://www.simplyguitar.com/course-category/beginner/>,
<https://www.guitarchalk.com/simply-guitar-review/>, <https://www.guitarworld.com/reviews/simply-guitar-review>,
<https://piano-help.hellosimply.com/en/collections/3270172-get-started-with-simply-guitar>.
Fender Play: <https://www.fender.com/play/courses/guitar-101-first-things-fast/lessons/get-set-up-electric>,
<https://www.guitarworld.com/features/i-used-fender-play-for-8-weeks-to-learn-the-guitar-from-scratch-heres-how-i-got-on>,
<https://play-support.fender.com/hc/en-us/articles/44538598249755-How-long-are-the-lessons>.
Rocksmith+: <https://www.rollingstone.com/product-recommendations/electronics/rocksmith-plus-ubisoft-pc-review-1234595472/>,
<https://www.guitarworld.com/reviews/ubisoft-rocksmith-review>, <https://www.ubisoft.com/en-gb/game/rocksmith/plus/guitar-lessons>.
JustinGuitar: <https://www.justinguitar.com/modules/beginner-1-first-steps>,
<https://justinguitar.com/guitar-lessons/module-1-practice-routine-b1-116>,
<https://community.justinguitar.com/t/how-to-pass-grade-1/2478>,
<https://community.justinguitar.com/t/one-minute-changes-exercise/2367>.
Guitar Tricks: <https://guitartricks.com/beginner>, <https://www.guitarchalk.com/guitar-tricks-review/>.
