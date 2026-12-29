# Adaptive training plan ("Coach")

A design for turning Guitar Trainer from a play-along app into a daily, adaptive
practice system: open the app, do today's recommended session, get tested
periodically, and have the next sessions shaped by the results. Everything below is
specified against the code that already exists (chart model, scoring engine,
difficulty levels, synthesised audio) and keeps the app's constraints: free,
offline, all data on the device.

Status: **Phases 0–3 implemented** (see `src/training/`), except reminders, which need a push relay. "Later" items are open. Phases and estimates are in §13. The same Coach also plans for a second instrument, the voice; what that changed is in §16.

---

## 1. What the player experiences

**Every day**

1. The home tab becomes **Today**: streak, minutes done this week, and a session of
   3–5 blocks sized to the player's time budget (default 20 min).
2. Each block is one tap away: a warm-up, a focused technique exercise, a song
   section at the right level, a short review of something learned earlier, and
   when due, a skill check.
3. Each block runs in the existing play engine (highway + scoring). Results go
   straight into the learner model; the next block may already be adjusted
   (tempo up after a clean run, down after a rough one).
4. Finishing one block keeps the streak. A "Quick 5" option exists for busy days.

**Periodically**

- **Placement test** on first use (6–10 short tasks, ~6 min) sets the starting point,
  or the player skips it and starts as a beginner.
- **Weekly checkpoint** (~5 min): one task on the current focus skill, one retention
  task on a skill learned earlier, one stretch task (next song level). Produces a
  short progress report.
- **Monthly assessment** (~10 min): re-runs the placement ladder around the player's
  current level to recalibrate and award milestones.

**Always explained.** Every recommendation carries its reason: *"Chord changes
Em→Am→D: 72% at 70 bpm on Tuesday. Today: same changes at 64 bpm, then the song at
Level 3."*

### Example week (20 min/day, goal "songs + rhythm")

| Day | Session | Why |
|---|---|---|
| Mon | Warm-up · Focus: open-chord changes 64 bpm · Song "Demo riff" L3 · Review: pentatonic box 1 | Chord changes rated 48 (learning), lowest among goal skills |
| Tue | Warm-up · Focus: strumming D-DU-UDU 80 bpm · Song L3 (loop bars 5–8) · Review: single-string melody | Interleave second skill; song had 61% on bars 5–8 |
| Wed | Warm-up · Focus: chord changes 68 bpm · **Checkpoint** (chord changes 70 · pentatonic 100 · song L4) | 6 days since last test, 3 sessions done |
| Thu | Comeback-light: review only, lower tempos | Warm-up accuracy 68% → off day |
| Fri | Warm-up · Focus: strumming 88 bpm · Song L4 · Review: chord changes | Checkpoint passed → L4 unlocked |
| Sat | Quick 5: chord changes 72 bpm | Player chose quick session |
| Sun | Rest (streak kept by one block or a freeze day) | |

---

## 2. Principles

1. **Train at the edge, not past it.** Target 80–90 % success. Training is fastest
   around an ~85 % success rate in the formal analysis by Wilson, Shenhav, Straccia
   and Cohen ([*The Eighty Five Percent Rule for optimal learning*, Nature
   Communications 2019](https://experts.arizona.edu/en/publications/the-eighty-five-percent-rule-for-optimal-learning/)); the result
   is derived for simple learners, so we treat it as a tuning target, not a law.
2. **Space and interleave.** Learned material comes back on a widening schedule;
   two focus skills alternate across days rather than one skill drilled for a week.
3. **Measure, don't guess.** Every adjustment comes from measured accuracy, timing
   precision and tempo. Results that the microphone cannot be trusted on are logged
   but down-weighted (§5).
4. **Music over drills.** Exercises are riffs, licks and real chord changes with a
   backing beat; every session applies the skill in a song.
5. **Short, consistent, kind.** Sessions default to 20 minutes, one block keeps
   the streak, and an off day lowers the bar instead of nagging.
6. **Explainable and local.** Rules, not black boxes; all data stays in IndexedDB
   with JSON export.

---

## 3. Skill model

Skills form a small prerequisite graph. Each skill has a measurable target
(accuracy at a tempo) and one or more exercise generators (§9).

| id | Skill | Category | Tier | Prereqs | Ref tempo → target | Measured by |
|---|---|---|---|---|---|---|
| `fret.single-string` | Single notes on one string | Fretting | 1 | – | 60 → 100 bpm quarters | melody accuracy |
| `fret.cross-string` | Notes across strings, open position | Fretting | 1 | single-string | 60 → 100 | melody accuracy |
| `basics.open-strings` | Open strings on the beat (first notes, picking hand only) | Picking | 0 | – | 50 → 80 half notes | accuracy + timing |
| `basics.first-frets` | Frets 1–3 on one string, one finger each, back to open | Fretting | 0 | – | 50 → 80 half notes | accuracy |
| `fret.chromatic` | 1-2-3-4 finger independence ("spider") | Fretting | 1 | single-string | 60 → 120 eighths | accuracy + timing σ |
| `fret.shifts` | Position shifts | Fretting | 2 | cross-string | 70 → 110 | accuracy |
| `pick.downstrokes` | Downstrokes on the beat | Picking/rhythm | 1 | – | 60 → 120 quarters | timing σ, accuracy |
| `pick.alternate-8` | Alternate picking, eighths | Picking/rhythm | 2 | downstrokes, chromatic | 70 → 140 | accuracy + σ |
| `pick.alternate-16` | Alternate picking, sixteenths | Picking/rhythm | 3 | alternate-8 | 60 → 110 | accuracy + σ |
| `rhythm.syncopation` | Off-beat rhythms, ties | Picking/rhythm | 3 | alternate-8 | 70 → 110 | timing |
| `rhythm.triplets` | Triplet feel / shuffle | Picking/rhythm | 3 | alternate-8 | 70 → 120 | timing |
| `chord.open` | Open chords E A D G C Em Am Dm | Chords | 1 | cross-string | 50 → 80 (changes every 2 beats) | chord accuracy |
| `chord.changes-open` | Changes between open chords | Chords | 2 | chord.open | 50 → 100 | changes/min at ≥85 % |
| `chord.power` | Power chords, palm muting | Chords | 2 | downstrokes | 70 → 140 eighths | accuracy |
| `chord.barre` | Barre chords (F, Bm shapes) | Chords | 3 | changes-open | 50 → 90 | chord accuracy |
| `chord.strum-patterns` | Strumming patterns (D DU UDU …) | Chords | 2 | chord.open, downstrokes | 70 → 120 | timing + accuracy |
| `chord.sevenths` | Dominant/minor 7ths, add9 | Chords | 3 | changes-open | 60 → 100 | chord accuracy |
| `lead.pent-box1` | Minor pentatonic box 1 | Lead | 2 | cross-string, alternate-8 | 70 → 140 eighths | accuracy |
| `lead.pent-boxes` | Pentatonic boxes 2–5, connecting | Lead | 3 | pent-box1, shifts | 70 → 130 | accuracy |
| `lead.major-scale` | Major scale, one position | Lead | 3 | pent-box1 | 70 → 130 | accuracy |
| `lead.hammer-pull` | Hammer-ons and pull-offs | Lead | 2 | cross-string | 70 → 120 | accuracy |
| `lead.slides` | Slides into/out of notes | Lead | 2 | shifts | 70 → 120 | accuracy |
| `lead.bends` | Half/whole-step bends in tune | Lead | 3 | pent-box1 | 60 → 100 | bend pitch error ≤ 25 cents |
| `lead.vibrato` | Vibrato control | Lead | 4 | bends | – | pitch modulation depth/rate |
| `time.metronome` | Playing locked to a click | Timing | 1 | – | 60 → 140 | timing σ, drift |
| `time.subdivisions` | Switching 4ths/8ths/16ths/triplets on the fly | Timing | 3 | alternate-16, triplets | 70 → 110 | timing |
| `ear.tuning` | Tuning by ear, checked by the tuner | Ear | 1 | – | – | cents error after tuning |

Repertoire is modelled separately: every **song × level** is an item with its own
rating and review schedule (§4.3). Song items are what the "apply" block draws from.

```mermaid
graph LR
  SS[single-string] --> CS[cross-string]
  SS --> CH[chromatic]
  CS --> SH[shifts]
  DS[downstrokes] --> A8[alternate-8]
  CH --> A8
  A8 --> A16[alternate-16]
  A8 --> SY[syncopation]
  A8 --> TR[triplets]
  CS --> OC[open chords]
  OC --> CC[open-chord changes]
  DS --> PC[power chords]
  CC --> BA[barre]
  OC --> ST[strum patterns]
  DS --> ST
  CC --> S7[sevenths]
  CS --> P1[pentatonic box 1]
  A8 --> P1
  P1 --> P5[boxes 2-5]
  SH --> P5
  P1 --> MJ[major scale]
  CS --> HP[hammer/pull]
  SH --> SL[slides]
  P1 --> BE[bends]
  BE --> VI[vibrato]
  A16 --> SD[subdivisions]
  TR --> SD
```

A skill is **open** (`src/training/unlock.ts`, one function shared by the planner, the
"unlocked" milestones and the skill map) when one of these holds:

- everything it builds on, **all the way down the chain**, has an effective rating ≥ 60
  (one strong rating in the middle is not enough: barre chords stay closed while open
  chords are shaky);
- the learner has already practised it and it is at most one tier above a skill rated ≥ 25;
- the skill itself is rated ≥ 60 (shown in a first check);
- a finished lesson of the First steps course drilled it.

A prerequisite that was solid and has gone rusty closes the last three again.

---

## 4. Learner model

### 4.1 State per skill

```ts
interface SkillState {
  skillId: string
  rating: number          // 0–100, Elo-style
  confidence: number      // recency-weighted attempt count
  tempoCeiling: number    // highest tempo with ≥85 % accuracy recently
  lastPracticedAt?: number
  lastTestedAt?: number
  ease: number            // review scheduling, starts 2.3
  intervalDays: number    // current review interval
  nextReviewAt?: number
  plateauStep?: number    // which intervention was applied last (§8)
  pinned?: boolean        // player chose to focus on this skill
}
```

Mastery bands: **new** < 20 · **learning** 20–50 · **developing** 50–75 ·
**solid** 75–90 · **mastered** ≥ 90.

### 4.2 Performance of one attempt

Every block (exercise rep, song section, test task) produces an attempt with the
scoring engine's numbers plus two additions the tracker needs to expose: the
distribution of hit timing errors and per-bar accuracy.

```
acc = (perfects + 0.8·goods) / total
tim = clamp(1 − σ_timing / 80 ms, 0, 1)        // σ of hit deltas after removing the median bias
                                                 // (fewer than 8 hits → tim = acc)
tmp = clamp(playedTempo / targetTempo, 0.5, 1)          // full credit at the target tempo
p   = 0.6·acc + 0.25·tim + 0.15·tmp              // performance, 0..1
```

Item difficulty (what the attempt was *against*):

```
d = tierBase(skill) + 30·log2(tempo / refTempo) + densityBonus + techniqueBonus
    tierBase: tier1 20 · tier2 40 · tier3 60 · tier4 80
    densityBonus: +0 quarters · +8 eighths · +16 sixteenths
    techniqueBonus: +5 per technique present (bend, slide, hammer/pull, palm mute)
```

Rating update (Elo-style, bounded 0–100):

```
score    = 1 for a clean run, else p / 0.85       // see below
expected = 1 / (1 + 10^((d − rating) / 25))
K = 6 for practice, 12 for tests, ×1.5 while confidence < 5
delta    = K·(score − expected)·2
a gain stops at d + 40                            // an item proves no more than that
          and at 75 + 14·progress                 // progress: start tempo 0 … target tempo 1,
                                                  // of the tempo shown: this run's if acc ≥ 0.85,
                                                  // else the fastest played that well before
          an accurate run at the target tempo: no stop; a clean practice round: at least +1
rating ← clamp(rating + delta, 0, 100)
confidence ← Σ over attempts of exp(−ageDays / 30)
```

Ten ordinary practice attempts can move a rating by roughly 30 points; a test moves
it twice as fast. Attempts flagged unreliable (§5) use K/3.

Why the score and the bound: real playing never reaches p = 1 (timing always spreads a
little, so p tops out near 0.92), while the expected score of an item below the rating
is close to 1. With the raw p every good run on such an item cost points and ratings
settled under the unlock line. Now:

- a clean run scores 1 and never lowers a rating. Clean is p ≥ 0.85 (about 90 % of the
  notes with ordinary timing), and also any practice run with acc ≥ 0.85 at the tempo
  that was asked: that is the run the tempo ceiling counts and the Coach calls "played
  cleanly", and a note only counts as hit when it was in time. A run the learner slowed
  down, and a skill-check task, keep the full measure (p);
- a weaker run still lowers it when the rating promised more (60 % playing settles about
  14 points above the item, 80 % about 27);
- gains stop 40 points above the item's difficulty, so easy material cannot run a rating
  up: a tier 1 exercise must be played cleanly at about its reference tempo (d = 20)
  before what builds on it opens at 60;
- the Coach only raises the tempo after runs of 85 % accuracy or more, so weak playing
  stays on easy items and under the line;
- slow rounds prove a skill up to "solid" (75) and no further. The rest, up to just under
  "mastered" (89), is earned on the way from the skill's start tempo to its target tempo:
  half way there the stop is 82. What counts is the tempo the learner has shown: a rough
  round at a fast tempo proves nothing about that tempo. Without this a hard skill,
  whose item difficulty is high already at the slowest tempo, read "mastered" after a
  few slow rounds and dropped out of the plan before it had ever been played at speed;
- the target tempo is where an exercise stops getting faster, and "mastered" (90 and up)
  means the same in every tier: played accurately there. Such a run has no stop, and a
  clean practice round adds at least a point: a few dozen clean rounds at the target,
  at most, carry any skill to 100, also an easy one whose item difficulty alone would
  stop it in the fifties or the eighties. A skill stays a main exercise until then.

The first check follows the same rule: a task passed below a skill's target tempo rates
the skill at most 89 (and never under the pass minimum, so it still opens what builds on
it), and where the task was the skill's own exercise (the same drill, and the same note
values, beats per chord and strums) its exercises start from the tempo shown. Stored data
from before these rules is aligned once (`migrate.ts`, `DRILL_REV` 2): tempo ceilings come
down to the target, and a practised skill that was never played accurately at its target
keeps at most the rating its fastest accurate tempo can show, so it is planned again.
That tempo is read from the stored rounds as well as from the ceiling: the ceiling follows
the last ten rounds and falls when those were warm-ups or a check at a set tempo, which
takes nothing back from a learner who did reach the target. A skill rated by the first
check alone (never practised) keeps its rating up to 89, so it is planned too.

One line says "clean" everywhere: 85 % of the notes. It counts for the tempo ceiling,
the day factor, the full score, and the step to a faster round. (The step used to need
90 %; a learner at a steady 85 to 89 % was told the round was clean and kept at the
same tempo, and took weeks for what a 90 % learner did in days.)

Simulated course graduates (planner.test.ts, 20 minutes a day): from 85 % up the first
tier 1 skill is solid within a week and played up to its target tempo within four, most
other tier 1 skills are solid within three weeks (playing with the click is still just
under the line after four), and the spider, power chords and alternate picking open
within four; no round is ever asked for faster than its skill's target. At 80 % ratings rise slowly and nothing is solid after four weeks; at
60 % nothing rises past the mid-forties and the tempo stays at the start.

Tempo ceiling: highest tempo among the last 10 attempts (≤ 30 days old) with
acc ≥ 0.85; if none qualifies, 0.8 × the lowest tempo attempted. A warm-up round can
raise the ceiling but never lowers it, clean or not: warm-ups are played cold, at
0.9 × the ceiling on purpose. Clean ones would otherwise push every faster run out of
the window, and each rough one cut the ceiling to nine tenths with no way back up (the
skill a learner plays best is the daily warm-up, not a main exercise). A rough warm-up
slows the rest of that day instead (the day factor).

Rust: a skill not practised for more than 14 days has an *effective* rating
`rating − 2·(days − 14)/7`, capped at −20. The stored rating is untouched; the
effective one drives planning and is shown as "rusty".

### 4.3 Song items

Key `${songId}:${level}` with `bestAccuracy`, `lastAt`, `ease`, `intervalDays`,
`nextReviewAt`, `weakBars: number[]` (bars under 70 % in the last run). A song level
counts as **learned** when accuracy ≥ 90 % at 100 % speed, which starts its review
schedule. "≥ 90 %" is asked in one place, `songLevelDone` in `review.ts`, which leaves
room for the last digit of the sum (§16.4).

A run carries an item on only when the item is on the song's own side (§16.8).

### 4.4 Review scheduling

SM-2-style, chosen for explainability; the MIT-licensed
[ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) is the drop-in upgrade
if we later want FSRS's better retention modelling.

```
first interval after mastery: 2 days
after a review with performance p:
  p ≥ 0.85 → interval ← max(1, round(interval × ease)); ease ← min(2.8, ease + 0.05)
  0.70 ≤ p < 0.85 → interval ← max(1, round(interval × 1.2))
  p < 0.70 → interval ← 1; ease ← max(1.3, ease − 0.2)
nextReviewAt ← now + interval days
```

---

## 5. Evidence quality

Pitch detection through a phone mic is noisy, so every attempt carries a
reliability flag used to down-weight it:

- **Coverage**: fraction of expected-note windows during which the detector reported
  a clear pitch (clarity above threshold). Coverage < 0.6 → unreliable (mic too
  quiet, wrong device, speaker bleed).
- **Calibration age**: latency calibration older than 30 days → tests are blocked
  until re-calibrated; practice is allowed but flagged.
- **Timing bias**: |median hit delta| > 40 ms across a whole session suggests the
  latency setting is off → recommend calibration rather than penalising timing.
- **Chords** are judged on the whole chord (which strings were struck, and that no
  other chord was), so chord skills are rated like any other. The first scorer took
  any one tone of a chord and chord ratings were capped at 75 while it did; that cap
  is gone.

---

## 6. Daily session planner

### 6.1 Inputs

Time budget (10/20/30/45 min), goals (any of: songs, rhythm & chords, lead,
technique, all-round), learner model, due reviews, test schedule, days since last
session, pinned skill.

### 6.2 Templates

| Budget | Blocks |
|---|---|
| 10 | focus 5 · song 4 · review 1 |
| 20 | warm-up 3 · focus 7 · song 7 · review 3 |
| 30 | warm-up 3 · focus 8 · second skill 6 · song 9 · review 4 |
| 45 | warm-up 4 · focus 10 · second skill 8 · song 15 · review 5 · ear/tuning 3 |

A due checkpoint (5 min) replaces the second skill or the review; a monthly
assessment (10 min) replaces focus + second skill that day.

The minutes are real: one round lasts its bars plus a four-beat count-in and a second
of silence (`roundSeconds`). A block gets the exercise length (4, 8, 16 or 32 bars)
and the number of rounds (at most 6) that fill its minutes, longer exercises before
more rounds. The song time is shared between up to three songs, each played through up
to three times (`SongBlock.passes`). An ear-training exercise is timed by its questions
(about a minute a round), also when it is the main exercise. `SessionRecord.minutesDone`
is the time actually played (the lengths of the recorded runs), not the planned minutes.

### 6.3 Choosing the focus skill

For every unlocked, not-mastered skill:

```
priority = goalWeight × (1 − effectiveRating/100) × recency × readiness
  goalWeight: 1.5 if the skill's category is in the player's goals, 0.6 otherwise, 1.0 all-round
  recency:    1 + min(daysSincePracticed, 7) / 7
  readiness:  clamp(mean prerequisite rating / 100, 0.6, 1.0)
```

The top skill is today's focus unless it was the focus on both of the last two days
(then the runner-up takes over, which produces natural interleaving). A pinned skill
always wins. The second-skill block takes the next in priority from a different
category.

Among finished skills the one that has waited longest goes first. A finished skill
(rated 100, no rust) has a priority of exactly zero, so once several are finished the
order of the list alone used to bring the same main exercise back two days in three.
Main exercise, second exercise and recap now go round all the finished skills. The
rule is for a priority of zero and nothing else: two skills that are level anywhere
else (both rusted to nothing, or one of them never practised) keep the order of the
skill list, as they always did.

The recap takes a due review first, then a rusty skill, then the known skill that has
waited longest. A skill that was the recap in one of the last three sessions waits its
turn, also when that recap was skipped.

### 6.4 Tempo and content for a block

```
startTempo = tempoCeiling × 1.05 × dayFactor          (first time: skill.startTempo)
dayFactor from the warm-up: acc ≥ 0.85 (a clean warm-up) → 1.0 · 0.75–0.85 → 0.95 · < 0.75 → 0.9
rounds: as many as fill the block (§6.2), at most 6
after each rep: acc ≥ 0.85 → tempo +5 % (max +15 % per session)
               0.75–0.85 → keep; the second such round in a row at one tempo → −5 %
               < 0.75 → tempo −8 %
never faster than the skill's target tempo (plan, rep steps, day factor)
               two reps < 0.6 → switch to the prerequisite variant or halve density
```

Song block. Which song: the songs take turns, the one that has waited longest first
(never played before anything else). The goal song from the set-up goes first whenever
it was not the last song played. A bundled song is offered once its lesson is finished
(`lessonLevel`): for a beginner, and for anyone who took lessons of the course, also
after leaving it half way. A player who never took the lessons and is past beginner
mode gets every song.

Level and speed move one step at a time from the level played most recently, and only
one of the two changes: a result ≥ 85 % at reduced speed (0.75 → 0.85 → 1) makes it one
step faster; ≥ 90 % at full speed moves up a level; < 70 % slows it one step; two
results < 70 % in a row go back one level at the same speed. A level cleared at full
speed is the floor, so replaying an easier level changes nothing. A beginner's first
song starts at the sparsest level at 75 % speed; a song that is new to a learner who
has played others starts at the level of their easiest song. Weak bars (< 70 %) are
looped before the full run.

### 6.5 Planner contract

```ts
interface SessionPlan { date: string; dayFactor: number; blocks: Block[] }
type Block =
  | { kind: 'warmup'; exercise: ExerciseRef; minutes: number }
  | { kind: 'focus' | 'second' | 'review'; skillId: string; exercise: ExerciseRef; tempo: number; reps: number; minutes: number; reason: string }
  | { kind: 'song'; songId: number; level: number; speed: number; loopBars?: [number, number]; minutes: number; reason: string }
  | { kind: 'test'; test: 'checkpoint' | 'monthly' | 'placement'; minutes: number }

planSession(model: LearnerModel, library: SongSummary[], prefs: Prefs, now: Date): SessionPlan
adaptAfterBlock(plan: SessionPlan, blockIndex: number, attempt: Attempt): SessionPlan
```

Both are pure functions over plain data so they can be unit-tested like the rest of
the engine.

---

## 7. Skill checks

| Test | When | Content | Length |
|---|---|---|---|
| Placement | first launch (skippable) | ladder of 10 tasks, stop after two consecutive fails | 4–7 min |
| Checkpoint | ≥ 6 days since last and ≥ 3 sessions in between | focus skill at tempoCeiling · retention task on a random solid/mastered skill · stretch: a song section at the next level | ~5 min |
| Monthly | ≥ 28 days since last placement/monthly | placement ladder from one tier below the current level upward | ~10 min |

**Placement ladder** (each task 30–40 s, with count-in): single-string melody 70 bpm
→ open-position melody 70 → Em–Am–D changes 60 → power-chord riff eighths 90 →
pentatonic box 1 eighths 80 → alternate-picked sixteenths 70 → F–C barre changes 60
→ blues lick with bends and hammer-ons 80 → strumming D-DU-UDU 90 → pentatonic
eighths 120. Passed task → related skills start at `d + 10`; failed → `d − 10`;
untouched skills inherit `mean(prerequisites) − 15`.

**Pass criteria** for any task: acc ≥ 0.85 and |median timing| ≤ 30 ms and
σ ≤ 60 ms. Tests run at 100 % speed, with the count-in, no pause or seek, one
attempt per day per task, and require calibration within 30 days.

**Effect**: test attempts update ratings with K = 12, set `lastTestedAt`, and the
checkpoint produces a report: rating deltas since the last checkpoint, tempo
ceilings gained, songs levelled up, and the next two weeks' focus.

---

## 8. Recommendation rules

| Trigger | Rule | Message pattern |
|---|---|---|
| Song result ≥ 90 % at 100 % speed | unlock next level; schedule review of this level | "Level 4 unlocked." |
| Song result 70–90 % | keep level, loop weakest bars next time | "Bars 5–8 were 58 %. Tomorrow loops them at 85 % speed." |
| Song result < 70 % | next time: same level at 80 % speed, or level down if two failures | "Let's slow it down before dropping a level." |
| Exercise rep ≥ 85 % twice | tempo +5 % (ratchet), never past the skill's target tempo | "Chromatic now clean at 104 bpm. Next: 109 bpm." |
| Two reps < 60 % | prerequisite variant or density halved | "Back to quarters at 72 bpm, then eighths." |
| Check passed below the skill's target tempo | next step +10 %, at most the target | "Power chords: 90 → 99 bpm." |
| Test failed twice | add prerequisite drill for 3 sessions; tempo −15 % | "We'll build this from the downstroke drill." |
| Session timing bias > 40 ms | recommend latency calibration | "Everything landed 45 ms late — recalibrate?" |
| Coverage < 0.6 in a session | mic/device advice, results flagged | "The mic barely heard you. Headphones or an interface help." |
| Plateau (§8.1) | intervention ladder | "Two weeks flat on barre chords: precision week at 48 bpm." |
| Return after ≥ 7 days | comeback session, no tests, lower tempos | "Welcome back. Easy day to shake the rust off." |
| 14 days without any song play | add a song block even for technique goals | "Time to play music with it." |

What is built and what is not: every row above is a card with the action it names.
Two of them describe a change of plan that the planner does not make. "Test failed
twice" proposes the prerequisite drill at the lower tempo as the card's action; no
planner rule adds it for three sessions. The plateau card names an intervention (§8.1);
no planner rule applies one. The guitar's cards still say so, as they did before
singing. A singer's cards do not (§16.5).

### 8.1 Plateau detection

For a skill with ≥ 8 attempts over ≥ 14 days and rating < 75: fit the slope of
rating against time; slope < 0.3 points/day means plateau. The intervention ladder
as designed: (1) precision week: tempo −20 %, reps doubled; (2) switch exercise
variant; (3) three sessions on the prerequisite skill; (4) show the skill's technique
tips and suggest filming yourself; then "parked" for two weeks.

As built, the detection and the card exist (`plateau.ts`, `recommend.ts`): the card
names the step `plateauStep` points at and carries its tempo as the action. Nothing
ever raises `plateauStep` (it is written as 0 and read), and the planner reads neither
it nor the plateau, so the card names the first step for as long as the skill stays
flat and the plan does not change. Applying and recording the ladder is not built.

---

## 9. Exercise library and generation

Exercises are generated as charts with the existing engine, so they get the same
highway, scoring and difficulty tooling as songs. Backing audio comes from the
synthesiser already used for the demo song (plucked reference notes + click), or
from the metronome alone for pure rhythm work.

| Generator | Parameters | Skills |
|---|---|---|
| `chromatic` | start fret, strings, note value, tempo, bars | fret.chromatic, pick.alternate-8/16 |
| `melody` | scale, position, contour (steps/skips), note value | fret.single-string, fret.cross-string, fret.shifts |
| `scaleRun` | scale/box, direction, note value, tempo | lead.pent-box1, lead.pent-boxes, lead.major-scale |
| `chordChanges` | chord list, beats per chord, strum pattern | chord.open, chord.changes-open, chord.barre, chord.sevenths |
| `strumPattern` | pattern (D/U/–), chord, bars | chord.strum-patterns, time.metronome |
| `powerChordRiff` | roots, rhythm (8ths, palm-mute flags) | chord.power |
| `metronomeSteady` | one open note per click | pick.downstrokes, time.metronome |
| `stringSkipping` | pattern, position | fret.cross-string, pick.alternate-8 |
| `legatoLick` | pentatonic cell with h/p markers | lead.hammer-pull |
| `slideLick` | target notes with slide-in/out | lead.slides |
| `bendTargets` | bend intervals, string/fret | lead.bends (scored on reached pitch) |
| `subdivisionSwitch` | bars alternating 4ths/8ths/16ths/triplets | time.subdivisions, rhythm.triplets, rhythm.syncopation |

Each generator returns `{ chart, difficulty, backing }` deterministically from its
parameters, so a test task is reproducible and its difficulty `d` is known in
advance. Variety comes from one parameter, `seed`: the planner sets it to the number of
earlier days on which the skill was practised, so a drill is the same notes all day and
at every tempo, and the next variation (the next chord pair, the next pentatonic box,
another melody) on the next day the skill comes up, whatever the practice rhythm.

When a default drill changes so much that a tempo earned on the old one no longer means
the same (`DRILL_REV` in `constants.ts`), `migrate.ts` corrects the stored tempos once
per learner, marked on the profile in the same transaction. Generators use the fretboard assignment and chord shapes already in
`music/`, and the chart's `beats` grid so the difficulty generator and per-bar
statistics work unchanged.

---

## 10. Data model (Dexie version 2)

```
skillStates  skillId (pk), rating, confidence, tempoCeiling, lastPracticedAt, lastTestedAt,
             ease, intervalDays, nextReviewAt, plateauStep, pinned
attempts     ++id, at, kind (warmup|practice|song|review|test), skillId?, songId?, level?,
             exerciseId?, params, tempo, targetTempo, speed, accuracy, perfects, goods, misses,
             timingMedianMs, timingStdevMs, coverage, durationSec, performance, reliable, sessionId
             indexes: at, skillId, songId, sessionId
sessions     ++id, date (YYYY-MM-DD, unique), plan, completedBlocks, minutes, dayFactor
tests        ++id, at, type, tasks, report
songItems    key `${songId}:${level}` (pk), bestAccuracy, lastAt, ease, intervalDays, nextReviewAt, weakBars
profile      id = 1: goals, dailyMinutes, startedAt, streak, longestStreak, lastSessionDate,
             placementDoneAt, pinnedSkillId
```

Skill definitions and generators live in code (versioned), never in the database.
A JSON export/import of all tables gives backup and device transfer. Since singing the
file is version 2: it holds both profiles, says which song each song number in its
rows meant, and carries what the row of each bundled song remembered (best scores,
plays, the level played last), so a guitar learner who moves phones keeps the best
scores on the starter songs. A copy of the app from before singing reads version 1
only: given a version 2 file it says "Unsupported training data version" and changes
nothing, and updating that copy is the cure (`SINGING.md` §2, "Backup, restore, reset").

---

## 11. UI

- **Today** (new home tab; Songs moves to second position): streak and weekly
  minutes, the session as a checklist with per-block "Start", "Why this?" toggles
  the explanation, "Quick 5" and "Rest day" actions. After each block a result
  sheet shows accuracy, timing, tempo change and the next block.
- **Progress** tab: skill map grouped by category with rating bars, bands and tempo
  ceilings; rating-over-time chart per skill; minutes per week; test history and
  checkpoint reports; milestones.
- **Test flow**: full-screen stepper with a task card (instructions, target tempo,
  what is measured), count-in, result, next. Controls for pause, seek and speed are
  hidden.
- **Onboarding**: goals, daily minutes, placement test or "start as beginner".
- **Settings** additions: daily minutes, goals, pinned skill, test cadence, data
  export/import.

Reminders: iOS installed web apps support Web Push (16.4+), but push needs a server
to send from, which conflicts with "no backend". Phase 3 options: an optional tiny
push relay (Cloudflare Worker) or no reminders beyond the home-screen badge.

---

## 12. Modules

```
src/training/
  skills.ts            SKILLS: SkillDef[] with prerequisites, tiers, tempos, tips, generators
  exercises/           one generator per table row in §9, each (params) => { chart, difficulty, backing }
  performance.ts       attemptPerformance(result, context) → { acc, tim, tmp, p, reliable, coverage }
  learner.ts           applyAttempt(state, attempt), effectiveRating(state, now), band(), tempoCeiling()
  review.ts            nextReview(ease, intervalDays, p)
  planner.ts           planSession(), adaptAfterBlock()
  assessment.ts        placementLadder(), checkpointTasks(model), applyTestResults()
  recommend.ts         recommendations(model, recentAttempts) → Recommendation[] (with reasons)
  plateau.ts           detectPlateau(attempts), nextIntervention(state)
src/features/today/    TodayPage, BlockRunner (wraps PlayPage in exercise/test mode)
src/features/progress/ ProgressPage, SkillMap, charts
src/features/test/     TestFlow
```

Changes needed in the existing engine first:

1. `ScoreTracker`: expose hit deltas (median, σ), per-bar accuracy, and detection
   coverage.
2. Play page modes: **exercise** (chart + synthesised backing or click only, reps
   with tempo changes between reps, no song file) and **test** (locked speed, no
   pause/seek, single attempt).
3. **Section loop** (A–B bars) with auto-slowdown, which the song block relies on.
4. Whole-chord scoring (done: the tracker in `features/play/scoring.ts`).

---

## 13. Phases and estimates

| Phase | Scope | Estimate |
|---|---|---|
| 0 · Engine prep | tracker statistics, coverage metric, exercise and test modes, section loop | 3–4 days |
| 1 · Coach MVP | 12 skills, 6 generators (chromatic, melody, scaleRun, chordChanges, strumPattern, powerChordRiff), learner model + review scheduling + planner with unit tests, attempts logging, Today page with a 3–4 block session, basic Progress page, placement test with 6 tasks, Dexie v2 | 1.5–2 weeks |
| 2 · Testing loop | weekly checkpoint and monthly assessment, checkpoint report, recommendation rules with explanations, plateau detection, song integration (weak-bar loops, level suggestions), comeback sessions, onboarding with goals | 1.5 weeks |
| 3 · Depth | remaining skills and generators (barre, 16ths, legato, slides, bends, subdivisions), chroma chord scoring, milestones, export/import, optional reminders | 2 weeks |
| Later | FSRS via ts-fsrs, difficulty calibration from opt-in anonymised data, ear-training module, adaptive warm-ups from fatigue signals | – |

Phase 1 alone already delivers "open the app, do today's session, see progress".

---

## 14. Risks and open questions

- **Measurement noise** is the main risk: a bad mic day looks like regression.
  Reliability gating (§5), tests only after calibration, and recency-weighted
  confidence limit the damage; the rust rule and slow K keep single sessions from
  swinging ratings.
- **Chord scoring leniency** makes chord skills optimistic until chroma scoring
  exists; they are capped meanwhile.
- **Teaching to the exercise**: a player can get good at our drills and not at
  music. Every session includes a song block, and checkpoints include a song
  stretch task.
- **Motivation**: streak kept by one block, quick sessions, no streak loss on a
  declared rest day. Avoid XP inflation; milestones tied to real tempo and mastery.
- **Open decisions for the owner**: default session length (20 min proposed); goal
  categories; whether ear training ships in Phase 1 or 3; reminders strategy; whether
  the first version ships without the placement test (start everyone at tier 1 and
  let ratings climb fast with the ×1.5 low-confidence factor).

---

## 15. References

- Wilson, Shenhav, Straccia & Cohen, *The Eighty Five Percent Rule for optimal
  learning*, Nature Communications 10:4646 (2019) —
  [publication record](https://experts.arizona.edu/en/publications/the-eighty-five-percent-rule-for-optimal-learning/),
  [open-access PDF](https://escholarship.org/content/qt0v22s4g4/qt0v22s4g4.pdf?t=sdxgqm).
- [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) (MIT), TypeScript
  implementation of the FSRS scheduler, candidate replacement for the SM-2-style
  review scheduling in §4.4.

---

## 15. First steps (added after the first real-beginner session)

A brand-new learner found the first sessions far too hard: the warm-up was the
chromatic spider at eighth notes, the focus block a cross-string melody, the song
at Level 3. The planner now has a **first-steps mode** while the learner's best
tier 0–1 rating is below `BEGINNER_MAX_RATING` (25). A learner who has finished
lessons that drilled a tier 1 skill or higher is never in this mode, whatever the
ratings: the Coach is told which lessons were really completed (`finishedLessons` in
coach.ts) and the plan builds on the skills they drilled. In first-steps mode:

- Two tier-0 skills with no prerequisites: `basics.open-strings` (generator
  `openStrings`: half notes on one or two open strings) and `basics.first-frets`
  (generator `firstFrets`: frets 0–3 on one string, back to the open string between
  fretted notes). `fret.single-string` uses `firstFrets` with four frets and quarter
  notes before the melody generator.
- Focus, second, review, quick and comeback candidates are limited to tier ≤ 1 and
  ranked tier-first, so tier 0 is practised until it leaves the beginner band.
- The warm-up is a *comfortable* skill (rated ≥ `WARMUP_COMFORT_RATING`, lowest tier
  first) and otherwise open strings; the spider is only a warm-up once it is easy.
- The first song is the sparsest level at `BEGINNER_SONG_SPEED` (75 %).
- Every exercise with a guide track offers **Listen first** on the ready screen: the
  part plays once without the microphone or scoring.


---

## 16. A second instrument: singing

The Coach plans, rates and checks singing with the code described above. Nothing was
forked: every rule that differs for a voice is an option or an optional field whose
default is the guitar's value, so a guitar plan is the same down to the byte whether
or not the voice exists (tests pin a recorded guitar plan against it). `SINGING.md`
has the skills, the songs and the scoring; this section is what changed in the Coach.

Two rules did move for the guitar with this work, both on purpose, and neither is
met by a recorded plan:

- Nine tenths on a song level is asked through `reachesMark` for both instruments
  (§16.4). A guitar run that is exactly 90 % and whose sum comes out a digit under
  (13 perfect, 4 good and 1 miss of 18 add up to 0.8999999999999999) now moves the
  song up, starts its review, gets the level card and the "mastered" milestone. The
  rule was always written "≥ 90 %"; the arithmetic was a digit short.
- Among finished skills (priority exactly zero) the one that has waited longest goes
  first (§6.3). Ties anywhere else keep the order of the list: 18000 random guitar
  days without a nine-tenths run and five of six simulated guitar learners over 45 to
  60 days plan exactly as the code before singing did, and the sixth, who finishes
  skills, differs from the first day two finished skills are in line together.

Every Coach operation takes the instrument, defaulting to guitar
(`getOrCreateTodaySession({ instrument })`, `songSummaries(i)`, `finishedLessons(i)`,
`coachRecommendations(…, i)`, `startFirstSteps(setup, now, i)`,
`completeFirstSteps(now, i)`); an exercise round is sorted by its skill id and a song
play by the song row. Each instrument has its own profile row, its own learner model
and its own session for a date. An unknown skill id is an error wherever something is
built or rated from it. A singer's runs, tests, song items and milestones are stamped
`instrument: 'voice'` in `coach.ts`.

### 16.1 Planner options

`planSession` reads these optional `PlannerInput` fields; `voicePlanOptions(range,
gentle)` in `voicePlan.ts` puts together the voice's values.

| Option | Default (guitar) | Voice | Why |
|---|---|---|---|
| `idPrefix` | `''` | `'voice-'` | two instruments can each have a plan for the same day |
| `warmupCategories` | picking, fretting, timing | pitch, range | |
| `maxBars` | 32 | 8 | a voice needs its rests |
| `minBars` | 4 | 8 | four bars of a long held note are one note; a short block gets fewer rounds, not shorter ones |
| `templates` | §6.2 | 10: warm-up 2 · focus 4 · song 4; 20: 3 · 6 · song 7 · review 4; 30 and 45: 3 · 7 · second 5 · song 10 · review 5; a gentle day, whatever the daily time: 2 · 2 · song 2 (§16.7) | a voice day always opens with a warm-up and has no ear block |
| `songSpeeds` | 0.75, 0.85, 1 | 1 | slowed down, a line outlasts the breath |
| `excludeCategories` | none | range, on a gentle day (§16.7) | |
| `stepsEasier` | 0 | 1, on a gentle day (§16.7) | every step exercise starts that many steps under the step reached, as on a comeback day; the warm-up is eased once, not twice; tempos are not touched |
| `sameDrillBy` | `'generator'` | `'skill'` | twelve singing skills share four generators |
| `loopWeakBars` | true | false | a bar is not a breath; the song page loops a whole line instead |
| `finishedTakeTurns` | false | true | with one skill left to finish, a finished skill takes every third day as the main exercise and fills the second exercise of a long day (below) |
| `maxSteps` | none | per skill, the highest step the singer's range holds; the range is the stored one, else the starting range of a lower voice (`rangeToSingIn` in `coach.ts`) | §16.3 |
| `copy` | `GUITAR_PLANNER_COPY` | `VOICE_PLANNER_COPY` | nothing is "played", and no sentence promises a slower or faster song |

The day is planned from what its template adds up to (not `prefs.dailyMinutes`),
which is the same number for every built-in guitar template. Singing is offered for
10, 20 or 30 minutes and has no 5-minute day: `quick` for a voice gives the 10-minute
day.

The minutes a singing plan shows are the minutes it takes. With `maxBars` under the
usual 32, a block can be far shorter than its template: six rounds of 8 bars at 60
are under four minutes of a seven-minute block. So a plan with such a limit writes
each block's `minutes` from its fitted rounds or passes (`planPlayingMinutes` of that
block, whole minutes, at least 1; a check keeps its five), and `plan.minutes` is their
sum. Measured over every kind of singer and day in `planner.voice.test.ts`: a plan
shows no more than the day asked for, 10 < 20 < 30 holds, and the 30-minute day
stays well under 30 (a round ends after 8 bars, a block after six rounds, a song after
three passes). With the ten real songs one case goes a minute over: a ten-minute day
with the weekly check and three short songs reads 11, because the check keeps its
five minutes whatever its tasks take (about two minutes of singing). Filling the long
days with a second exercise per block is not built. A plan without a limit (the
guitar's, also when 32 is named) keeps its template minutes.

One skill left to finish (`finishedTakeTurns`). Skills rated 90 or more are not in
line while any skill is still open, so with a single skill left that skill was the
main exercise every day, and a day with a second exercise had none. The last step of
"Hold a note steady" (8 beats inside 35 cents, two notes a round) is such a skill for
a voice that spreads by about 25 cents: in the long runs it was the main exercise 20
to 25 days running, and a 30-minute day came to about 15 minutes. With the option:

- when every skill in line has been the main exercise two days running (the repeat
  limit of §6.3), a finished skill takes the day, the one that has waited longest,
  sung where it was finished (its last step, its target tempo);
- a day with a second exercise and nothing else in line gets a finished skill for it,
  from another area if there is one, by turns as well.

While two or more skills are open nothing changes, and once every skill is finished
the finished skills are the line (§6.3). The guitar does not set the option: there
the one skill that is left is the main exercise every day, as before.

Two planner rules only singing meets, both about a tier 0 skill that other skills
build on ("Match a note"; no guitar tier 0 skill is a prerequisite):

- It stays in the recap rotation and is the warm-up again after a week without
  practice. It would otherwise leave the plan when beginner mode ends, go rusty and
  close everything built on it.
- While its stored rating is under the unlock line (60) it stays in scope as a main
  exercise. Everything built on it, all the way up, is closed until it gets there (§3),
  and as a recap every few days it took a singer who was solid on everything the
  lessons taught three weeks and more, and some never. By the stored rating, not the
  rusted one: a skill that was solid and has only rested is refreshed by the warm-up.
  It takes its turn with the others by the usual priority, with one exception: once it
  is all that a skill not yet open waits for (with it at the line that skill would
  open), it goes first in line, and its reason reads "The next exercises build on it."
  The limit on repeating a main exercise (§6.3) still gives every third day to another
  one. Measured with graduates on ten-minute days (one exercise a day, no recap): by
  priority alone the skills no lesson taught waited up to two weeks for it alone at a
  spread of 30 to 35 cents; first in line, one to three days.

### 16.2 A tempo floor

`SkillDef.minTempo` is the slowest a skill is ever asked for. Every singing skill has
one; no guitar skill does. A block stores `params.minTempo` only when its skill has
one. The floor holds everywhere a tempo is lowered: the start tempo, the warm-up and
comeback factor, the day factor, `nextRepTempo(…, minTempo)` after a rough round (at
the floor the round is repeated at the floor), `exerciseForBlock`, a stored plan
brought within its targets, and a check task.

### 16.3 Step skills: a ladder where slower is not easier

A held note, a slide and a longer line do not get easier when they are slower. Such a
skill has `steps: SkillStep[]` (`{ label, params, bonus, span? }`) and one tempo
(ref = start = target = floor). `SkillState.step` is to it what the tempo ceiling is
to the others. The rules of §4.2 and §6.4 are read on the ladder:

| Rule for a tempo | The same rule for a step |
|---|---|
| start at the ceiling | the block is built on `state.step`, no higher than `maxSteps[skill.id]`; the block stores `step`, `startStep`, and `maxStep` when the range ends the ladder early |
| warm-up and comeback at 0.9 × | one step easier, never under the first |
| `d` from the tempo | `d = tierBase + steps[step].bonus` (`itemDifficulty` at the reference tempo), in practice and in a check alike |
| ≥ 0.85 → +5 %, at most +15 % in a session | `nextRepStep`: the next step, at most one above the step the block started on |
| < 0.75 → −8 % | the step below: easier, never slower |
| two in-between rounds at one tempo → −5 % | two in-between rounds on one step → the step below |
| day factor after a rough warm-up | pending step blocks start one step easier (only after a warm-up under 0.75) |
| tempo ceiling from the last 10 attempts in 30 days | the highest step `s` at or below the run's that has two clean, reliable runs at `s` or above opens `s + 1`; three counted runs in a row under 0.6 on the step reached or below go back one. A warm-up can raise it, never lower it |
| gain stops at `d + 40` and at 75 + 14 · progress; no stop at the target | `ratingDelta` unchanged, with `{ start: 0, target: top }`, the run's tempo set to its step and the ceiling to the step below the one reached. `top` is `params.maxStep`, else the last step |
| (no tempo rule) | a loss is bounded as a gain is, and a round of fewer than four notes counts for its share (below) |

So no step below the top carries a rating past 89, and only an accurate run on the
top step reaches 100. `maxStepFor(skill, range)` is the highest step a voice range
holds (a slide to the octave needs 12 semitones); with it a singer with a small range
finishes a skill on the highest step their voice can hold. The exercise generators
ask the same function, so when the range was made smaller in the middle of a day the
exercise is built on the highest step that fits, and the run says which step that
was. Worked stops, pinned through the real exercises: "Match a note" 50, 62, 70, then
100; "Hold a note steady" 60, 68, 76, then 100.

**A loss is bounded on a ladder** (`stepRatingDelta` in `learner.ts`). Each step owns
a part of the scale, from what the step under it leads to up to what it leads to
itself ("Match a note": 0–50, 50–62, 62–70, 70–100), and a rough round moves the
rating only inside the part of the step it was sung on:

- not at all while the rating is above what that step leads to. Those points were
  earned higher up, or given by the set-up, and that step cannot give them back;
- never below what the step under it leads to, nor below what the step under the one
  reached leads to. Being promoted to a stricter step is no evidence against the steps
  sung cleanly to get there.

Without this the first skill sank as it was promoted: its warm-up, one step easier on
purpose, could only lower a rating above 50, and its last step (35 cents) cost more
than four-note rounds earned. Under 60 it closed everything built on it. The step
itself still comes down after three rounds in a row under 60 %, and the floor with
it. A tempo skill has no such bound and needs none: its item difficulty moves
smoothly with the tempo.

**A short round counts for its share**: a round of a step skill with fewer than four
notes (`STEP_ROUND_FULL_NOTES`) moves the rating by `notes / 4` of what it would, up
and down. The long holds fit two notes into the eight bars a sung round may last; one
missed note of two used to move the rating like half a round of four missed.

`RepOutcome.nextParams = { step }` carries the next step to the block runner as
`nextTempo` carries the next tempo. A fixed-tempo skill rated by the tempo rule alone
would be "at its target" on every accurate run, which is why the ladder exists.

### 16.4 Checks

Singing has the weekly checkpoint and no other. The voice set-up marks the starting
check done whatever is answered, and `finishTest` refuses a placement or monthly
check for a voice. `voiceCheckDue` asks `isTestDue` as if a monthly check had been
taken this moment and with a fresh sound sync, so the weekly check is never hidden
behind a monthly one and never waits for calibration; there is none on a gentle day.

`checkpointTasks(…, options)` takes `CheckpointOptions`: `criteria`, `verb`,
`paramsFor`, `maxBars`, `minTempoOf`, `songsHaveSpeeds`, `copy`. For a voice
(`voiceCheckOptions(range)`): the pass mark `VOICE_TEST_PASS = { minAccuracy: 0.8,
maxMedianMs: 10000, maxStdevMs: 10000 }`, "Sing …", at most 8 bars, tempo never under
the floor, a step skill at its one tempo on the step reached and no higher than the
range holds, and a singer's words (tasks titled by what is sung, "Check: N of M done
well"). The mark is 0.8 because a singer inside the band on every note, but only
just, earns "good" (0.8) on each. Timing is measured and never fails a sung check.
The pass mark is compared through `reachesMark` (tolerance 1e-9, in `review.ts`,
handed on by `assessment.ts`): `(0.8 × n) / n` comes out a digit under 0.8 for some
note counts. No guitar verdict changes at 0.85: no mix of perfect, good and missed
notes sums a digit under that mark.

Nine tenths on a song level is asked the same way, through `songLevelDone`
(`reachesMark(accuracy, 0.9)`), **for both instruments**: by the plan that moves a
song up, the first review date, the level card and the loop card beside it, the song
milestone, and the song page for singing. This is a deliberate guitar difference from
before singing. A guitar run that is exactly 90 % and sums a digit under (13 perfect,
4 good, 1 miss of 18; 73 of the note counts up to 600 have such a mix) used to keep
its level and get the loop of its weak bars; it now moves up, starts the review of
the level and raises "Level N mastered". One note either side nothing changes.
Tests pin the case for the guitar in `planner.test.ts`, `review.test.ts`,
`recommend.test.ts` and `milestones.test.ts`.

A check that was passed never lowers the tempo practice starts from. A check is rated
by its one run (`finishTest` hands `applyAttempt` no history), and one run under the
mark that holds a tempo (0.85) reads as "eight tenths of what was asked". A sung
check passes from 0.8, so between the two marks the check "went well" and the next
exercise was a fifth slower. `applyTestResults` therefore keeps the skill's
`tempoCeiling` as it was, "none yet" included, when the task passed under 0.85. A
guitar pass is at 0.85 already; a check that was not passed lowers the tempo as before.

For a voice the sound-sync age is always 0 (`syncAgeDays`): a sung result is never
flagged or blocked for want of calibration (§5).

### 16.5 Advice

`recommendations(ctx, options)` takes `{ instrument, passCriteria, songSpeeds,
calibrate, stepSkills }`. `instrument: 'voice'` implies the sung pass mark, one song
speed and no calibration card. With one speed there is no slower-song card and no
weak-bars loop card. A skill at its tempo floor gets no slower-tempo card. Step
skills get step-worded cards (`step-ratchet`, `step-fallback`,
`test-passed-step-up`) or none. The Coach hands in only the runs sung in a song's
present key (§16.8) and only runs of songs it offers.

A singer's cards differ from the built-in ones in three more ways; the guitar's are
letter for letter and rule for rule what they were.

- **No numbers a singer cannot use.** No card names a tempo ("two clean rounds in a
  row. Next it goes a little quicker."; the action still carries the tempo), a level
  of a song is named as the song page names it (""In tune" went well. Next comes
  "Hold the long notes"."), and nothing is "unlocked": a singer can choose any
  level from the first day.
- **From the present, and gone when overtaken.** The round cards read the last two
  counted rounds of a skill in any block (warm-up, main exercise, recap), not the main
  exercise alone, and the tempo card is dropped once the skill's tempo ceiling has
  reached what it proposes. The cards about a check go once the skill has been sung
  since (the two-checks card once it has been sung cleanly since), and "a little
  quicker" after a check is only promised where the next exercise is quicker. The
  same holds the other way: after two hard rounds the card says "a calmer pace next
  time" only where the next exercise starts under the tempo of those rounds (it starts
  a little above the tempo sung cleanly so far, which a clean round earlier in the
  block still holds and a warm-up never lowers). Otherwise it reads "listen first,
  then once more", which is true of any next round.
- **Nothing the plan does not do.** After two checks that did not go well the card
  says so and offers the exercise under the skill; on a plateau it says the skill has
  stayed the same and that a few easy rounds often help. Neither announces a change
  of plan, because no planner rule makes one (§8, §8.1).

### 16.6 Milestones

A step reached for the first time is a milestone of type `tempo` with key
`step:${skill.id}:${n}`; the "clean at N bpm" milestone is not raised for a step
skill. Band, tempo and song milestones take the instrument for their words only;
keys, kinds and values are the guitar's. For a singer:

- a stage is named as the skill map names it in plain mode, from one table
  (`PLAIN_STAGE_NAMES` in `constants.ts`: New, Learning, Solid, Strong, Mastered), so a
  milestone and the map never give one stage two names;
- a quicker tempo is "clean, and a little quicker" (the first clean tempo: "sung
  cleanly"), with no number;
- a song level is named as on the song page and is "done well": "Hot Cross Buns:
  "Whole tune" done well".

Stored for a voice (`milestonesFor`), a milestone is stamped, and a streak or test
milestone gets the key prefix `voice:` so three days of singing are not swallowed by
three days of guitar.

### 16.7 The tired mark and the gentle day

"My voice is tired" (`markVoiceTired`) writes the date on the singing profile and
skips every open block of the day as a single skipped block is skipped: nothing is
recorded and no rating moves. That day and the day after are gentle days
(`voicePlanOptions(range, true)`): a template of their own, warm-up 2 · main exercise
2 · one song 2, whatever the singer's daily time; every exercise on a ladder one step
under the step reached (`stepsEasier: 1`: a shorter hold, a wider band); no skill of
the `range` category; no check; and one line of explanation first. The gentle day
used to borrow the 10-minute template, so for a singer on ten minutes a day, where
the set-up starts everyone, it was the usual plan block for block. Tempos and song
levels are not eased: sung slower a line lasts longer, and an easier song level is an
echo level, which is not less singing. After a counted round of slides the singer is
asked how it felt; "Tight" lowers the top of the stored range by one note
(`recordFelt`), whatever the round scored.

### 16.8 Songs to sing

A song has six levels that score the same notes at one speed; the level ladder of
§6.4 applies with the speed list `[1]`. A summary carries `levelDurations`, and the
passes of a song block are fitted to the level about to be sung (an echo level lasts
about twice the tune). The Coach offers a song when it fits the singer's range in
some key and each skill it names under `needs` is rated 50 or more
(`coachOffersSong`). The range is the one the song page sings in (`rangeToSingIn`):
for a singer without a stored range, whom no screen produces, that is the starting
range of a lower voice, where the Coach used to take every song as fitting where it
is written and every ladder as open to its top. While the course runs a song waits for its lesson; once the
course is ended on the profile the whole course counts (`lessonsForSongs`). On the
guitar, leaving the course half way still does not open the later songs.

The key rule (`satHigh` in `voicePlan.ts`): a run reports, about the top three
semitones of the piece, `voice.topMissed` (notes there that came out low; a note
that was not heard is not counted), `topTotal` (notes there), and about the notes
under them `restTotal` and `restMissed` (missed for any reason). A run "sat high"
when all of this holds: at least two top notes came out low; the top is not most of
the tune (`topTotal ≤ restTotal`; ten of the seventeen notes of Hot Cross Buns are
"top", so two flat notes anywhere in it used to count); most of the notes under the
top counted; and the share of top notes sung low is at least 0.25 above the share of
the other notes that were missed (compared in whole numbers, multiplied out by both
counts: as two divisions a run exactly on the margin, 2 of 3 against 5 of 12, came out
a digit under). A run that was flat, unheard or lost everywhere is
a hard level, and the level rule answers it. A run stored before the tracker
reported the last three numbers is never read as "too high". Two counted runs in a
row that sat high, both sung since the song was last moved, mean the key is too
high, not the level too hard: the song goes down one semitone, the item's low streak
is cleared and `keyLoweredAt` is set, so key and level never drop on the same day.
The next plan gives "That one sat high for you, so we moved the song down a little."
as the reason until the song has been sung again.

A song item belongs to one side. `recordSongPlay` carries an item on only when it is
on the song's own side (the stamp); an item of the other instrument under the same
key is a stranger left by a restore on another device, where song numbers can name
other songs, and the run starts a fresh item of its own side in its place.

### 16.9 Starting points

A singer who has sung before, or who leaves the course before its last lesson,
starts with "Match a note" at 65 on its second step (`seededFirstSkill`;
`PLACEMENT_PASS_MIN_RATING`, what a passed starting check gives on the guitar), so the
next tier is open on the first day and stays open: the rating is above what its first
two steps lead to, so a rough round there cannot take it back (§16.3). It used to be
seeded on the unlock line itself, and one warm-up round with a note missed closed
everything the set-up had just opened. Nothing earned is lowered. A graduate is rated
by what they sang in the lessons, and gets "Match a note" as a main exercise until it
has reached the line, first in line once it is all a new skill waits for (§16.1).

### 16.10 What is proven

`planner.voice.test.ts` runs simulated singers through weeks of plans with the real
exercises and the real rating: a singer who sings every round cleanly, and singers
whose every note is off by a normal error of 25, 30 and 35 cents (seeded, so the same
singers on every run), each for six weeks, once having skipped the course and once
having finished it. Held there: what the set-up opened stays open, "Match a note"
never falls under the unlock line for a singer who skipped the course, every skill
gets its turn, and a graduate reaches the line and meets the skills no lesson taught.
The graduates are run on ten-minute days as well, where a day has one exercise and no
recap: there the five skills no lesson taught all come within six weeks, the first
within three, and they wait at most three days for "Match a note" alone.
`coach.voice.test.ts` runs the Coach against a real database (fake-indexeddb) for
both instruments side by side. No plan has been sung by a person: the singers are a
model of per-note error and nothing else, and whether the ladders and bonuses fit
real voices is open.

Known and not repaired:

- A singer whose notes spread by about 25 cents can stay under 90 on the last step of
  "Hold a note steady" (8 beats inside 35 cents, two notes a round) for weeks. It is
  no longer the main exercise every day (`finishedTakeTurns`, §16.1), but it is still
  the main exercise two days in three until it is finished, and a round of two notes
  is a small sample however it is weighed. On the guitar a single skill left under 90
  is still the main exercise every day.
- A skill that has just opened can close again when a skill under it dips back under
  60 before the new one was first practised. The floor under a ladder step stops that
  for "Match a note" and the other step skills; a tempo skill has no floor, and a
  check that did not go well can take one from 61 to 59 the day after it opened
  something. Seen once in the long runs, for a singer at a spread of 40 cents; not
  for the singers at 25 to 35.
