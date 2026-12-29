/**
 * Writes what the browser check of the singing side (e2e/singer.mjs) feeds into the app as its
 * microphone. The takes are skipped unless a folder is named:
 *   E2E_FIXTURES=e2e/output/fixtures npx vitest run src/features/play/voice/e2eVoiceFixtures.test.ts
 * (The last block of the file is no take and always runs: the key that hides the page of the early proof.)
 *
 * Two sets of takes, each with an index the browser check reads:
 * - voice-check.json: the one exercise the hidden page /voice-check shows ("Match a note", first step,
 *   in the "Lower voice" starting range), sung in every way the early proof needs.
 * - singer-walk.json: what a singer sings on a walk through the whole singing side, in those same
 *   starting notes: the hum and the slides the range finder asks for, the three notes of "Meet the
 *   note", the practice round and the song of lesson 3, the first day's warm-up and song, a song from
 *   the library whole and one line of it, and a guitar's low E for the tuner at the end.
 *
 * A take is what a phone would hear from the first beat of the song on: the virtual singer, the app's
 * own scored track (click and starting notes) coming out of the speaker at the same level, and the
 * room, as a phone's microphone on a table picks them up (`phoneMic`). The takes sung "with headphones
 * on" have no speaker in them.
 *
 * Every take is scored here first, the way the microphone is scored in the app, and is only written
 * when it comes out as the browser check will expect. So when that check fails, the take is known to
 * be what its name says, and the fault is on the way through the browser: the player, its clock, the
 * worklet. What the page and this file build has to be the same exercise: the index carries its id and
 * its notes (`chartOf`), and the browser check compares both with the page's.
 *
 * The walk has no page that shows what it will be asked to sing, so its takes are made for the
 * exercises and songs the app builds for one known singer, by the functions the screens call, and
 * each take carries what it was sung for (`sungFor`, or the song, its level and its key). The app
 * stores the same facts with every run, and the browser check compares the two after each one.
 * What a run does not store (the key of a song, the line that was practised, which of three notes was
 * met) the browser check can only know from how the take was heard, so those takes are also sung here
 * into what the app could have built instead, and must not come out clean there (`sungInto`).
 */
import 'fake-indexeddb/auto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { voicePreviewKey } from '../../../app/features'
import { loadRealBank } from '../../../audio/instrument/realBank.testutil'
import { resampleLinear } from '../../../audio/resample'
import { SYNTH_SAMPLE_RATE, encodeWav, renderStrings } from '../../../audio/synth'
import type { Chart } from '../../../chart/types'
import { db } from '../../../db/db'
import { COURSE, lessonById } from '../../../lessons/course'
import { lessonDrillExercise } from '../../../lessons/material'
import { DEFAULT_RANGES, defaultRange } from '../../../music/keys'
import { midiToName } from '../../../music/pitch'
import { VOICE_LEVELS, arrange, songKey, vocalSong } from '../../../songs/vocal'
import { renderScoredTrack } from '../../../songs/vocal/render'
import { checkpointTasks } from '../../../training/assessment'
import { completeFirstSteps, exerciseForBlock, exerciseForTask, getOrCreateTodaySession, songSummaries, startFirstSteps } from '../../../training/coach'
import { renderExerciseBacking, renderExerciseGuide } from '../../../training/exercises/backing'
import { DEFAULT_TUNING } from '../../../training/exercises/builder'
import { exerciseParams, generateExercise } from '../../../training/exercises/index'
import { skillById, skillsFor } from '../../../training/instruments'
import { stepWithin } from '../../../training/learner'
import { attemptPerformance } from '../../../training/performance'
import { loadLearnerModel, loadProfile } from '../../../training/store'
import type { ExerciseBlock, GeneratedExercise, SongBlock } from '../../../training/types'
import { voiceCheckOptions } from '../../../training/voicePlan'
import { loadVoiceProfile, saveVoiceRange } from '../../../training/voiceProfile'
import { focusSkillFor, singingRange } from '../../test/taskResult'
import { NoteMatcher, matchNotes } from '../../voice/noteMatch'
import { RANGE_DETECTOR, STEPS, Take, VoiceListener, finderReducer, newFinder, type FinderState } from '../../voice/rangeFinder'
import { runVerdict, type RunVerdict } from '../runVerdict'
import { mix, phoneMic } from '../simCases.testutil'
import { analyseMic } from '../simulate'
import { voiceDetector } from './judge'
import { simulateVoice, type VoiceSimulationResult } from './simulateVoice'
import { sing, type SungNote } from './virtualSinger.testutil'

const dir = process.env.E2E_FIXTURES
/** The rate of the virtual microphone's audio context (e2e/lib/virtualMic.mjs). */
const SAMPLE_RATE = 48000
/** Seconds of room before the song when a take is scored here: the count-in, from which the tracker takes the level of the room. */
const COUNT_IN = 2
/** What the Coach calls a clean round. */
const CLEAN = 0.85

/**
 * What a take has to fit: every note to sing, then every note the app sings first, each as pitch (MIDI
 * number), start and length in seconds. The page puts the same line on itself (`chartOf` in
 * src/features/dev/VoiceCheckPage.tsx, to the letter), so a build whose exercise has other notes than
 * these takes is told apart at once. The exercise's id cannot do that: it names how the exercise was
 * asked for, not what came out.
 */
function chartOf(chart: Chart): string {
  const mark = (n: { midi: number; time: number; duration: number }) => `${n.midi}@${n.time.toFixed(2)}+${n.duration.toFixed(2)}`
  return [...chart.notes.map(mark), 'after', ...(chart.voice?.cues ?? []).map(mark)].join(' ')
}

/** The exercise of /voice-check, built by the same calls as src/features/dev/VoiceCheckPage.tsx. */
function checkExercise(): GeneratedExercise {
  const skill = skillById('voice.pitch.match')
  if (!skill) throw new Error('the skill "Match a note" is gone')
  const generatorId = skill.generators[0]
  const params = exerciseParams(skill, generatorId, skill.startTempo, { step: 0, bars: 8, ...DEFAULT_RANGES.lower })
  return renderExerciseBacking(generateExercise(skill, generatorId, params, DEFAULT_TUNING), { guide: true })
}

interface ScoredTake {
  /** From the first beat of the song on: what the browser check plays. */
  pcm: Float32Array
  scored: VoiceSimulationResult
  hits: number
  verdict: RunVerdict
  /** What the Coach makes of the round. */
  accuracy: number
}

/** What reaches the microphone in the room, heard by the phone after a count-in of room alone, and what the app makes of it against `chart`. */
function takeOf(chart: Chart, room: Float32Array): ScoredTake {
  const lead = COUNT_IN * SAMPLE_RATE
  const mic = new Float32Array(lead + room.length)
  mic.set(room, lead)
  const recording = phoneMic(mic, SAMPLE_RATE)
  const scored = simulateVoice(chart, chart.notes, recording, { sampleRate: SAMPLE_RATE, micLead: COUNT_IN })
  return {
    pcm: recording.subarray(lead),
    scored,
    hits: scored.result.perfects + scored.result.goods,
    verdict: runVerdict(scored.summary, scored.result),
    accuracy: attemptPerformance(scored.result).acc,
  }
}

/**
 * Writes a performance. The file holds whole numbers of 16 bits and cuts off what is above full level.
 * What was scored is the performance before it was written: the two are the same sound only while
 * nothing is cut.
 */
async function writeWav(folder: string, file: string, pcm: Float32Array): Promise<void> {
  expect(pcm.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0), `the loudest moment of ${file}`).toBeLessThan(1)
  writeFileSync(path.join(folder, file), Buffer.from(await encodeWav(pcm, SAMPLE_RATE).arrayBuffer()))
}

describe.skipIf(!dir)('the takes of the voice check', () => {
  const out = path.resolve(dir ?? '.')
  const written: Record<string, { file: string }> = {}
  let exercise: GeneratedExercise
  /** The app's scored track and its guide track, as the speaker plays them, at the microphone's rate. */
  let track: Float32Array
  let guide: Float32Array
  let seconds: number
  let notes: number

  beforeAll(async () => {
    mkdirSync(out, { recursive: true })
    exercise = checkExercise()
    track = resampleLinear(exercise.backing!, exercise.backingSampleRate, SAMPLE_RATE)
    guide = resampleLinear(await renderExerciseGuide(exercise), exercise.backingSampleRate, SAMPLE_RATE)
    seconds = track.length / SAMPLE_RATE
    notes = exercise.chart.notes.length
  })

  const take = (room: Float32Array): ScoredTake => takeOf(exercise.chart, room)
  const save = async (key: string, t: ScoredTake) => {
    const file = `voice-check-${key}.wav`
    await writeWav(out, file, t.pcm)
    written[key] = { file }
  }
  const voice = (how: { octave?: number; cents?: number } = {}) => sing(exercise.chart.notes, { sampleRate: SAMPLE_RATE, seconds, ...how })

  it('is one round of "Match a note" on its first step, in the "Lower voice" range', () => {
    expect(exercise.skillId).toBe('voice.pitch.match')
    expect(exercise.params.step).toBe(0)
    expect(exercise.chart.voice).toMatchObject({ low: DEFAULT_RANGES.lower.low, high: DEFAULT_RANGES.lower.high })
    // Enough notes that "85 % of them" means something, and a starting note from the app before each.
    expect(notes).toBeGreaterThanOrEqual(4)
    expect(exercise.chart.voice!.cues.length).toBe(notes)
  })

  it('sung in tune an octave below the lanes, over the speaker: a clean round, and the octave is known', async () => {
    const t = take(mix(voice({ octave: -1 }), track))
    expect(t.verdict).toBe('counted')
    expect(t.hits).toBe(notes)
    expect(t.accuracy).toBeGreaterThanOrEqual(CLEAN)
    expect(t.scored.feedback.octave).toBe(-1)
    await save('octave-down', t)
  })

  it('sung 150 cents flat, over the speaker: heard and counted, and no note is on pitch', async () => {
    const t = take(mix(voice({ cents: -150 }), track))
    expect(t.verdict).toBe('counted')
    expect(t.hits).toBe(0)
    // Heard on every note: this is a singer who was under the notes, not a phone that was too far away.
    expect(t.scored.result.coverage).toBeGreaterThanOrEqual(0.8)
    expect(t.scored.feedback.reasons.low).toBe(notes)
    await save('flat', t)
  })

  it('nobody sings and the speaker is not heard: nothing is scored', async () => {
    const t = take(new Float32Array(track.length))
    expect(t.hits).toBe(0)
    expect(t.verdict).toBe('unscored')
    await save('silence', t)
  })

  it('nobody sings and the speaker plays the scored track: no note counts and nothing is scored', async () => {
    const t = take(track)
    expect(t.hits).toBe(0)
    expect(t.verdict).toBe('unscored')
    await save('own-track', t)
  })

  it('the guide track alone: the app scores its own notes, and knows them for its own', async () => {
    const t = take(guide)
    // Why the guide stays off on a bare speaker: left to itself it sings every note right.
    expect(t.hits).toBe(notes)
    // And how a run with the guide on is stopped from counting.
    expect(t.scored.ownSound).toBe(true)
    await save('guide', t)
  })

  it('sung in tune at pitch with headphones on: a clean round, and nothing of the app is heard', async () => {
    const t = take(voice())
    expect(t.verdict).toBe('counted')
    expect(t.hits).toBe(notes)
    expect(t.accuracy).toBeGreaterThanOrEqual(CLEAN)
    // A singer taken for the speaker would turn a headphones run into "the phone heard its own sound".
    expect(t.scored.ownSound).toBe(false)
    await save('in-tune', t)
  })

  it('writes the index of the takes', () => {
    expect(Object.keys(written).sort()).toEqual(['flat', 'guide', 'in-tune', 'octave-down', 'own-track', 'silence'])
    writeFileSync(path.join(out, 'voice-check.json'), JSON.stringify({ exercise: exercise.id, chart: chartOf(exercise.chart), title: exercise.title, notes, seconds, takes: written }, null, 1))
  })
})

/**
 * What decides the notes of a sung exercise, as the app stores it with every round (`Attempt.skillId`
 * and `Attempt.params`). The browser check compares this with the stored round: an app that built
 * another exercise than the take was sung for is then told apart from an app that scored the right
 * one badly. The exercise's id is no use for that: a lesson, a plan and a check each give the same
 * notes another id.
 */
interface SungFor {
  skillId: string
  generatorId: string
  tempo: number
  bars: number
  /** The step of a skill that climbs a ladder; null for one that moves by tempo. */
  step: number | null
  /** The variation of the day. */
  seed: number
  low: number
  high: number
  easy: number
}

function sungFor(exercise: GeneratedExercise): SungFor {
  const { tempo, bars, step, seed, low, high, easy } = exercise.params
  const whole = (value: unknown, name: string): number => {
    if (typeof value !== 'number') throw new Error(`the exercise ${exercise.id} does not say its ${name}`)
    return value
  }
  return {
    skillId: exercise.skillId,
    generatorId: exercise.generatorId,
    tempo,
    bars,
    step: typeof step === 'number' ? step : null,
    seed: typeof seed === 'number' ? seed : 0,
    low: whole(low, 'lowest note'),
    high: whole(high, 'highest note'),
    easy: whole(easy, 'easy note'),
  }
}

interface ExerciseTake {
  file: string
  sungFor: SungFor
  /** The step in the words of its skill ("close notes"); null for an exercise that moves by tempo. */
  stepLabel: string | null
  notes: number
  seconds: number
}

interface SongTake {
  file: string
  builtinId: string
  title: string
  /** Level index, 0 to 5, and its name on the screen. */
  level: number
  levelName: string
  /** The one line that is sung, for "Practise one line"; absent for the whole song. */
  onlyLine?: number
  /** Semitones the song is moved from where it is written: its key for this singer. */
  shift: number
  /** The song's lowest and highest note in that key, as the key card names them. */
  reach: string
  notes: number
  seconds: number
}

describe.skipIf(!dir)('the takes of the walk through the singing side', () => {
  const out = path.resolve(dir ?? '.')
  /** The singer of the walk: the starting notes of a lower voice, which the set-up offers by name. */
  const RANGE = DEFAULT_RANGES.lower
  // The names the walk looks for on the screen, from the app's own lists: the six levels of a song, and
  // the skills of each side (the skill map of a singer shows the singing ones and none of the guitar's).
  const index: Record<string, unknown> = {
    range: RANGE,
    rangeNames: `${midiToName(RANGE.low)} to ${midiToName(RANGE.high)}`,
    levels: VOICE_LEVELS.map((level) => level.name),
    skills: { singing: skillsFor('voice').map((skill) => skill.name), guitar: skillsFor('guitar').map((skill) => skill.name) },
  }
  const songs = new Map<string, SongTake>()
  /**
   * What reached the microphone in each take that was written, by file. A check that says "sung in tune,
   * heard as on the note" proves that the app built what the take was sung for only if the same take
   * goes badly on anything else the app could have built in its place: the cases below that sing a take
   * into the wrong round, key or line show that it does.
   */
  const rooms = new Map<string, Float32Array>()
  /** A written take sung into another chart than its own: what the app would make of it. */
  const sungInto = (file: string, chart: Chart): ScoredTake => {
    const room = rooms.get(file)
    if (!room) throw new Error(`no take was written as ${file}`)
    return takeOf(chart, room)
  }

  beforeAll(() => {
    mkdirSync(out, { recursive: true })
  })

  /**
   * The singer the browser check seeds on /voice-check (`CheckSeeds.singer` there, with nothing asked
   * for): the same calls in the same order, on an empty database of this test's own.
   */
  const seededSinger = async (now: number): Promise<void> => {
    await db.delete()
    await db.open()
    await saveVoiceRange(defaultRange('lower', now), now)
    await startFirstSteps({ experience: 'new', dailyMinutes: 10 }, now, 'voice')
  }

  /** One exercise sung in tune at pitch over the speaker, written once it is known to be a clean round. */
  const exerciseTake = async (file: string, exercise: GeneratedExercise): Promise<ExerciseTake> => {
    const chart = exercise.chart
    const track = resampleLinear(exercise.backing!, exercise.backingSampleRate, SAMPLE_RATE)
    const seconds = track.length / SAMPLE_RATE
    const room = mix(sing(chart.notes, { sampleRate: SAMPLE_RATE, seconds }), track)
    const t = takeOf(chart, room)
    expect(t.verdict, file).toBe('counted')
    expect(t.hits, file).toBe(chart.notes.length)
    expect(t.accuracy, file).toBeGreaterThanOrEqual(CLEAN)
    await writeWav(out, file, t.pcm)
    rooms.set(file, room)
    const skill = skillById(exercise.skillId)
    const step = exercise.params.step
    return { file, sungFor: sungFor(exercise), stepLabel: typeof step === 'number' ? (skill?.steps?.[step]?.label ?? null) : null, notes: chart.notes.length, seconds: Math.round(seconds * 100) / 100 }
  }

  /**
   * One level of a song (or one line of it) in this singer's key, sung in tune at pitch over the
   * speaker. Placed and arranged by the two calls every song screen's run comes from: the key for the
   * singer's notes (`songKey`), then the arrangement in that key (`arrange`).
   * The same song at the same level is sung once and shared by every part of the walk that sings it.
   */
  const songTake = async (builtinId: string, level: number, onlyLine?: number): Promise<SongTake> => {
    const key = `${builtinId}-level${level}${onlyLine === undefined ? '' : `-line${onlyLine}`}`
    const made = songs.get(key)
    if (made) return made
    const song = vocalSong(builtinId)
    if (!song) throw new Error(`no song to sing called ${builtinId}`)
    const { shift, fits } = songKey(song, RANGE, 0)
    expect(fits, `${song.title} fits the starting notes`).toBe(true)
    const chart = arrange(song, { shift, level, onlyLine })
    const track = resampleLinear(renderScoredTrack(chart, SYNTH_SAMPLE_RATE), SYNTH_SAMPLE_RATE, SAMPLE_RATE)
    const seconds = track.length / SAMPLE_RATE
    const room = mix(sing(chart.notes, { sampleRate: SAMPLE_RATE, seconds }), track)
    const t = takeOf(chart, room)
    expect(t.verdict, key).toBe('counted')
    expect(t.hits, key).toBe(chart.notes.length)
    expect(t.accuracy, key).toBeGreaterThanOrEqual(CLEAN)
    const file = `walk-song-${key}.wav`
    await writeWav(out, file, t.pcm)
    rooms.set(file, room)
    // The reach of the whole song in this key, as the key card of the song page says it ("D3 to F#3").
    const whole = arrange(song, { shift, level }).voice!
    const take: SongTake = {
      file,
      builtinId,
      title: song.title,
      level,
      levelName: VOICE_LEVELS[level].name,
      ...(onlyLine === undefined ? {} : { onlyLine }),
      shift,
      reach: `${midiToName(whole.low)} to ${midiToName(whole.high)}`,
      notes: chart.notes.length,
      seconds: Math.round(seconds * 100) / 100,
    }
    songs.set(key, take)
    return take
  }

  it('a hum, a slide down and a slide up that the range finder turns into easy notes', async () => {
    // One singer, one breath of level for all three: the slides are judged against the level of the hum.
    const singer = { easy: 52, bottom: 44, top: 62 }
    const sung: SungNote[] = [
      { time: 0.5, duration: 2.6, midi: singer.easy },
      { time: 5, duration: 3, midi: singer.easy, slideTo: singer.bottom },
      { time: 10, duration: 3, midi: singer.easy, slideTo: singer.top },
    ]
    const heard = phoneMic(sing(sung, { sampleRate: SAMPLE_RATE, seconds: 14 }), SAMPLE_RATE)
    const piece = (from: number, to: number) => heard.slice(Math.round(from * SAMPLE_RATE), Math.round(to * SAMPLE_RATE))
    const pieces = { hum: piece(0.3, 3.4), down: piece(4.8, 8.3), up: piece(9.8, 13.3) }

    // The walk as the screen makes it: the room while the singer reads, then each step sung when it opens
    // (here a second and a half after the one before went quiet), each slide twice.
    const ROOM = 1.5
    const GAP = 1.5
    const order = [pieces.hum, pieces.down, pieces.down, pieces.up, pieces.up]
    const length = Math.round((ROOM + 3) * SAMPLE_RATE) + order.reduce((total, p) => total + p.length + Math.round(GAP * SAMPLE_RATE), 0)
    const mic = new Float32Array(length)
    let at = Math.round(ROOM * SAMPLE_RATE)
    for (const p of order) {
      mic.set(p, at)
      at += p.length + Math.round(GAP * SAMPLE_RATE)
    }
    const frames = analyseMic(mic, { sampleRate: SAMPLE_RATE, spectrum: false, preRoll: 0, detector: { pitch: true, ...RANGE_DETECTOR } }).map(({ wall, frame }) => ({ freq: frame.freq, clarity: frame.clarity, rms: frame.rms, time: wall }))
    const listener = new VoiceListener(SAMPLE_RATE)
    let state: FinderState = finderReducer(newFinder(), { type: 'start' })
    let step = new Take(STEPS[state.step])
    for (const frame of frames) {
      if (frame.time < ROOM) {
        listener.rest(frame)
        continue
      }
      if (state.stage !== 'listen') break
      step.add(listener.hear(frame), frame.time)
      if (step.status !== 'done') continue
      state = finderReducer(state, { type: 'heard', heard: step.heard, at: 0 })
      if (state.stage === 'listen') step = new Take(STEPS[state.step], true)
    }
    expect(state.stage).toBe('result')
    const range = state.range!
    expect(range.source).toBe('measured')
    expect(range.easy).toBe(singer.easy)
    // Both edges within a semitone of what was sung, and never past it.
    expect(range.measuredLow! - singer.bottom).toBeGreaterThanOrEqual(0)
    expect(range.measuredLow! - singer.bottom).toBeLessThanOrEqual(1)
    expect(singer.top - range.measuredHigh!).toBeGreaterThanOrEqual(0)
    expect(singer.top - range.measuredHigh!).toBeLessThanOrEqual(1)

    const files: Record<string, { file: string; seconds: number }> = {}
    for (const [name, pcm] of Object.entries(pieces)) {
      const file = `walk-range-${name}.wav`
      await writeWav(out, file, pcm)
      files[name] = { file, seconds: pcm.length / SAMPLE_RATE }
    }
    index.finder = { ...files, steps: STEPS, sung: singer, range: { low: range.low, high: range.high, easy: range.easy }, names: `${midiToName(range.low)} to ${midiToName(range.high)}` }
  })

  it('three takes that slide up onto the notes of "Meet the note" and hold them', async () => {
    const targets = matchNotes(RANGE)
    // As the tool hears a take when it listens for `target`: the room first, then the voice, in the range the tool sets the detector to.
    const ROOM = 1
    const heardAs = (pcm: Float32Array, target: number) => {
      const mic = new Float32Array(Math.round(ROOM * SAMPLE_RATE) + pcm.length)
      mic.set(pcm, Math.round(ROOM * SAMPLE_RATE))
      const frames = analyseMic(mic, { sampleRate: SAMPLE_RATE, spectrum: false, preRoll: 0, detector: { pitch: true, ...voiceDetector(RANGE) } }).map(({ wall, frame }) => ({ freq: frame.freq, clarity: frame.clarity, rms: frame.rms, time: wall }))
      const listener = new VoiceListener(SAMPLE_RATE)
      const matcher = new NoteMatcher(target, ROOM)
      for (const frame of frames) {
        if (frame.time < ROOM) listener.rest(frame)
        else matcher.listen(listener.hear(frame), frame.time)
      }
      return matcher.view()
    }
    const sung: Float32Array[] = []
    const takes: Array<{ file: string; midi: number; seconds: number }> = []
    for (const [i, midi] of targets.entries()) {
      // From three semitones under, as someone who looks for the note with their voice, then held.
      const pcm = phoneMic(
        sing(
          [
            { time: 0.1, duration: 0.7, midi: midi - 3, slideTo: midi },
            { time: 0.8, duration: 2, midi },
          ],
          { sampleRate: SAMPLE_RATE, seconds: 3, legato: true },
        ),
        SAMPLE_RATE,
      )
      expect(heardAs(pcm, midi), `note ${i + 1} (${midiToName(midi)})`).toMatchObject({ status: 'found', octave: 0 })
      const file = `walk-meet-${i + 1}.wav`
      await writeWav(out, file, pcm)
      sung.push(pcm)
      takes.push({ file, midi, seconds: pcm.length / SAMPLE_RATE })
    }
    // "Found" in the browser says the tool heard this note only if no other take would do: each take
    // sung for another of the three notes is not that note, though its slide passes close by.
    for (const [i, midi] of targets.entries()) {
      for (const [j, pcm] of sung.entries()) {
        if (j !== i) expect(heardAs(pcm, midi).status, `the take for note ${j + 1} sung when note ${i + 1} is asked for`).not.toBe('found')
      }
    }
    index.meet = { takes }
  })

  it('lesson 3: its practice round is the exercise of the voice check, and its song is echoed line by line', async () => {
    const lesson = lessonById('v03-match')
    if (!lesson?.drill || !lesson.play) throw new Error('lesson 3 of the singing course has lost its round or its song')
    // The round of the lesson, as the lesson screen builds it for this singer. The early proof sings
    // the same notes on /voice-check, so its takes (in tune, flat, nobody) are the lesson's as well.
    const round = lessonDrillExercise(lesson, DEFAULT_TUNING, RANGE)
    const check = checkExercise()
    expect(chartOf(round.chart)).toBe(chartOf(check.chart))
    const track = resampleLinear(check.backing!, check.backingSampleRate, SAMPLE_RATE)
    index.lesson = {
      id: lesson.id,
      number: lesson.number,
      rounds: lesson.drill.rounds,
      drill: {
        sungFor: sungFor(round),
        stepLabel: skillById(round.skillId)?.steps?.[0]?.label ?? null,
        notes: round.chart.notes.length,
        seconds: track.length / SAMPLE_RATE,
        takes: { 'in-tune': 'voice-check-octave-down.wav', flat: 'voice-check-flat.wav', silence: 'voice-check-silence.wav' },
      },
      song: await songTake(lesson.play.songId, lesson.play.level),
    }
  })

  it('the weekly check of a singer fresh from the set-up: one task, and it is the round of the voice check', async () => {
    // The tasks as the check screen builds them (`buildTasks` and `prepareMedia` in
    // src/features/test/TestFlow.tsx): for the seeded singer, in the singer's notes.
    const now = Date.now()
    await seededSinger(now)
    const skills = skillsFor('voice')
    const [model, profile] = [await loadLearnerModel('voice'), await loadProfile('voice')]
    const range = singingRange(await loadVoiceProfile())
    const tasks = checkpointTasks(model, skills, await songSummaries('voice'), now, focusSkillFor(model, profile, skills), voiceCheckOptions(range))
    // The browser check sings the takes of the voice check into this task, so it has to be that round
    // and no other, and the only one: a Coach that asks a fresh singer for more shows here first.
    expect(tasks.map((task) => task.generatorId === 'song' ? 'song' : task.skillIds[0])).toEqual(['voice.pitch.match'])
    const round = exerciseForTask(tasks[0], undefined, range)
    if (!round) throw new Error('the task of the check builds no exercise')
    expect(chartOf(round.chart)).toBe(chartOf(checkExercise().chart))
    const step = round.params.step
    index.check = {
      tasks: tasks.length,
      sungFor: sungFor(round),
      stepLabel: typeof step === 'number' ? (skillById(round.skillId)?.steps?.[step]?.label ?? null) : null,
      notes: round.chart.notes.length,
      seconds: Math.round((round.backing!.length / round.backingSampleRate) * 100) / 100,
      takes: { 'in-tune': 'voice-check-octave-down.wav' },
    }
  })

  it('the first day of a singer who leaves the course: the warm-up on its first two steps, and the first song', async () => {
    // The seeded singer, taken out of the course on Today as the browser check does it.
    const now = Date.now()
    await seededSinger(now)
    await completeFirstSteps(now, 'voice')
    const session = await getOrCreateTodaySession({ settings: {}, now: new Date(now), instrument: 'voice' })
    const blocks = session.plan.blocks
    const first = blocks[0]
    expect(first && first.kind !== 'song' && first.kind !== 'test', 'the day opens with an exercise').toBe(true)
    const warmup = first as ExerciseBlock
    const skill = skillById(warmup.skillId)
    if (!skill) throw new Error(`the plan names a skill nobody knows: ${warmup.skillId}`)
    // A clean round moves a step skill one step up, and no further than one above where the block began.
    // The takes are for the step the block starts on and for the one above it.
    const ladder = skill.steps ?? []
    expect(ladder.length, 'the warm-up climbs a ladder of steps').toBeGreaterThan(0)
    const last = ladder.length - 1
    const top = stepWithin(warmup.params.maxStep, last, last)
    const start = stepWithin(warmup.params.step, last, 0)
    const steps: Record<number, ExerciseTake> = {}
    const rounds: Record<number, GeneratedExercise> = {}
    for (const step of new Set([start, Math.min(start + 1, top)])) {
      // The round as the block runner asks for it: the stored block on this round's step, in the singer's notes.
      rounds[step] = exerciseForBlock({ ...warmup, params: { ...warmup.params, step } }, DEFAULT_TUNING, RANGE)
      steps[step] = await exerciseTake(`walk-today-step${step}.wav`, rounds[step])
    }
    // "A clean round moves the step up" is seen in the browser as: the take for the step above, sung in
    // the next round, is clean. That shows the app built the step above only if the same take is not
    // clean on the step below, and the other way round.
    if (start + 1 in steps) {
      expect(sungInto(steps[start + 1].file, rounds[start].chart).accuracy, 'the take for the step above, sung into the round of the step the block began on').toBeLessThan(CLEAN)
      expect(sungInto(steps[start].file, rounds[start + 1].chart).accuracy, 'the take for the step the block began on, sung into the round of the step above').toBeLessThan(CLEAN)
    }
    const songBlock = blocks.find((b): b is SongBlock => b.kind === 'song')
    if (!songBlock) throw new Error('the first day has no song')
    const record = await db.songs.get(songBlock.songId)
    if (!record?.builtinId) throw new Error('the song of the first day is not one of the songs to sing')
    // The blocks by what they are and where they stand: a block's id carries the date, and the browser
    // check may run on the other side of midnight.
    index.today = {
      blocks: blocks.map((b) => b.kind),
      warmup: { skillId: warmup.skillId, skillName: skill.name, reps: warmup.reps, startStep: start, steps },
      song: { block: blocks.indexOf(songBlock), passes: songBlock.passes ?? 1, ...(await songTake(record.builtinId, songBlock.level)) },
    }
  })

  it('a song from the library: the whole tune, and one line of it for practice', async () => {
    const builtinId = 'sing-hot-cross-buns'
    const WHOLE_TUNE = 2
    expect(VOICE_LEVELS[WHOLE_TUNE].name).toBe('Whole tune')
    // The third line ("One a penny, two a penny, hot cross buns"). Not the second: in this song the first
    // two lines are the same three notes, so a take of the second cannot show which of them was opened.
    const LINE = 2
    const whole = await songTake(builtinId, WHOLE_TUNE)
    const line = await songTake(builtinId, WHOLE_TUNE, LINE)
    const song = vocalSong(builtinId)!

    // The line asked for is the line sung: its take fits no other line of the song. (A build that always
    // opened the first line would otherwise pass for one that opened the line that was picked.)
    for (const other of song.lines.keys()) {
      if (other === LINE) continue
      const wrongLine = sungInto(line.file, arrange(song, { shift: line.shift, level: WHOLE_TUNE, onlyLine: other }))
      expect(wrongLine.verdict === 'counted' && wrongLine.accuracy >= CLEAN, `the take for line ${LINE + 1} is a clean run of line ${other + 1} as well`).toBe(false)
    }
    // The key the app put the song in is the key it was sung in: a semitone either way and the same take
    // is far from clean. A stored song run does not say its key, so this is how the browser check knows.
    for (const off of [-1, 1]) {
      const wrongKey = sungInto(whole.file, arrange(song, { shift: whole.shift + off, level: WHOLE_TUNE }))
      expect(wrongKey.accuracy, `the take in this singer's key, sung into the song ${off < 0 ? 'a semitone lower' : 'a semitone higher'}`).toBeLessThan(0.5)
    }
    index.song = { whole, line }
  })

  it('the low E string of a guitar, for the tuner after all the singing', async () => {
    // The open low E of the first guitar lesson's practice round, on the recorded guitar, left to ring.
    const lesson = COURSE.find((l) => l.drill)
    if (!lesson) throw new Error('the guitar course has no practice round')
    const chart = lessonDrillExercise(lesson, DEFAULT_TUNING).chart
    const lowE = chart.notes.find((n) => n.midi === 40 && n.fret === 0)
    if (!lowE) throw new Error('the first guitar round has no open low E')
    const pcm = phoneMic(renderStrings({ ...chart, notes: [{ ...lowE, time: 0.1, duration: 3 }], duration: 3.5 }, { bank: await loadRealBank(), sampleRate: SAMPLE_RATE }), SAMPLE_RATE)
    // As the tuner listens: the guitar's own detector range.
    const pitched = analyseMic(pcm, { sampleRate: SAMPLE_RATE, spectrum: false, preRoll: 0, detector: { pitch: true, minFreq: 55, maxFreq: 1500, threshold: 0.93 } })
      .map(({ frame }) => frame)
      .filter((frame) => frame.freq > 0 && frame.clarity >= 0.85)
    expect(pitched.length).toBeGreaterThan(50)
    const cents = pitched.map((frame) => 1200 * Math.log2(frame.freq / 82.407)).sort((a, b) => a - b)
    expect(Math.abs(cents[cents.length >> 1])).toBeLessThan(15)
    await writeWav(out, 'walk-low-e.wav', pcm)
    index.tuner = { file: 'walk-low-e.wav', note: 'E', octave: 2, hz: 82.4 }
  })

  it('writes the index of the walk', () => {
    expect(Object.keys(index).sort()).toEqual(['check', 'finder', 'lesson', 'levels', 'meet', 'range', 'rangeNames', 'skills', 'song', 'today', 'tuner'])
    writeFileSync(path.join(out, 'singer-walk.json'), JSON.stringify(index, null, 1))
  })
})

/**
 * Not a take, and never skipped: what keeps the page of the early proof out of sight. /voice-check is
 * registered by `voicePreviewKey()` alone (src/main.tsx), so the page is for whoever stored the key and
 * for nobody else, before the release and after it. The browser check sees the first half ("without
 * the key the page does not exist"); what the release changes cannot be seen there until the flag is
 * flipped, so it is asked here of the same source with the flag read as true.
 */
describe('the key that shows the hidden check page', () => {
  const stubStorage = (stored: Record<string, string>) => vi.stubGlobal('localStorage', { getItem: (key: string) => stored[key] ?? null })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('is the stored preview key, and only the value 1', () => {
    stubStorage({ 'gt.voice': '1' })
    expect(voicePreviewKey()).toBe(true)
    for (const value of ['0', 'true', '', ' 1']) {
      stubStorage({ 'gt.voice': value })
      expect(voicePreviewKey(), JSON.stringify(value)).toBe(false)
    }
    stubStorage({})
    expect(voicePreviewKey()).toBe(false)
    stubStorage({ 'gt.voice.other': '1' })
    expect(voicePreviewKey()).toBe(false)
  })

  it('is false where there is no storage, or the storage is blocked', () => {
    vi.stubGlobal('localStorage', undefined)
    expect(voicePreviewKey()).toBe(false)
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('storage is blocked')
      },
    })
    expect(voicePreviewKey()).toBe(false)
  })

  it('is not the release: once the singing side is released, a device without the key still has no check page', async () => {
    // The module as it will be on the day of the release: the same source, with the one flag flipped.
    const source = readFileSync(path.resolve('src/app/features.ts'), 'utf8')
    expect(source).toContain('export const VOICE_RELEASED = false')
    const released = stripTypeScriptTypes(source.replace('export const VOICE_RELEASED = false', 'export const VOICE_RELEASED = true'))
    const after: typeof import('../../../app/features') = await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(released)}`)
    expect(after.VOICE_RELEASED).toBe(true)
    stubStorage({})
    expect(after.voiceEnabled()).toBe(true)
    expect(after.voicePreviewKey()).toBe(false)
    stubStorage({ 'gt.voice': '1' })
    expect(after.voicePreviewKey()).toBe(true)
  })
})
