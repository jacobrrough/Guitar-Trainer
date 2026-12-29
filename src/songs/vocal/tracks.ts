/**
 * The two tracks of a song to sing, made from its charts and from nothing else: no profile, no
 * database, no screen, and no word to a worker. The same functions make them on either thread.
 *
 * The worker imports this file (see `synth.worker.ts`) and the page reaches it through `guitar.ts`.
 * The trap is importing `render.ts` or `guitar.ts` from here: `guitar.ts` is the worker's own client,
 * and the bundler refuses a worker that imports it ("Circular worker imports detected"). What a run
 * is, where it is kept and whose key it is in stays in `render.ts`.
 *
 * Two tracks, and the difference between them is the whole speaker policy:
 *
 * - The scored track plays while the microphone listens. It holds the click and the app's cues (the
 *   starting note, the guide's turns on the echo levels) and nothing the singer is scored on, so a phone
 *   on a table cannot sing the song into its own microphone. The tracker stops listening around a cue.
 * - The guide track is for listening first, and for headphones: the same click and cues, the singer's
 *   own line sung by the guide voice on the first four levels, and the chords strummed on the guitar.
 */
import type { SampleBank } from '../../audio/instrument/bank'
import { encodeWav, limitPeaks, renderChartBacking, renderDrums, SYNTH_SAMPLE_RATE } from '../../audio/synth'
import { renderVoiceNotes } from '../../audio/voice'
import type { Chart } from '../../chart/types'
import { levelIndex, VOICE_LEVELS } from './levels'

/**
 * Level of the chord stem against the guide voice. The stem comes back at about the loudness of a sung
 * note; at half of that the tune stays in front. Chosen by the numbers, not yet by ear.
 */
const CHORD_GAIN = 0.5

/**
 * How the chord stem is asked of the guitar's render. No click from it: the scored track already
 * holds the click, and two clicks would be twice as loud.
 */
export const CHORD_STEM = { plucks: true, click: false } as const

/** What plays while the microphone scores: the click and the cues of the chart. */
export function renderScoredTrack(chart: Chart, sampleRate = SYNTH_SAMPLE_RATE): Float32Array {
  const track = renderDrums(chart, { sampleRate })
  const cues = renderVoiceNotes(chart.voice?.cues ?? [], { sampleRate, length: track.length })
  for (let i = 0; i < track.length; i++) track[i] += cues[i]
  return track
}

/** Adds the notes to sing, sung by the guide voice, on the levels where the guide doubles the singer. In place. */
export function addMelody(track: Float32Array, chart: Chart, level: number, sampleRate: number): Float32Array {
  if (!VOICE_LEVELS[levelIndex(level)].doubled) return track
  // Cues and scored notes never sound together, so the one voice sings both without one cutting the other.
  const melody = renderVoiceNotes(chart.notes, { sampleRate, length: track.length })
  for (let i = 0; i < track.length; i++) track[i] += melody[i]
  return track
}

/**
 * The guide without its chords: the scored track, and on the levels where the guide doubles the singer
 * (`VOICE_LEVELS[level].doubled`) the notes to sing as well. It is what the guide falls back to when
 * the chords cannot be made.
 */
export function renderGuideVoice(chart: Chart, level: number, sampleRate = SYNTH_SAMPLE_RATE): Float32Array {
  return addMelody(renderScoredTrack(chart, sampleRate), chart, level, sampleRate)
}

/** Puts the chord stem under a track at `CHORD_GAIN` and holds the mix under full scale. In place; returns the mix. */
export function mixChords(track: Float32Array, chords: Float32Array, sampleRate: number): Float32Array {
  const shared = Math.min(track.length, chords.length)
  for (let i = 0; i < shared; i++) track[i] += CHORD_GAIN * chords[i]
  return limitPeaks(track, sampleRate)
}

/** One run's sound, as it is asked for: everything in it can be copied to a worker as it is. */
export interface SungJob {
  /** The arrangement: its click and cues are on both tracks, its notes are sung by the guide on a level it doubles. */
  chart: Chart
  /** The chords strummed under the guide (`accompanimentChart`); null when they could not be arranged. */
  chords: Chart | null
  /** Level index 0 to 5: whether the guide doubles the singer. */
  level: number
  sampleRate: number
}

/** The two tracks of a run as WAV files. */
export interface SungTracks {
  /** The scored track. */
  audio: Blob
  /** The guide track. Without its chords it is the voice and the click; without anything, the scored track. */
  guide: Blob
}

/**
 * Both tracks of one run, from the click to the two WAV files, in one go on whichever thread calls it.
 * `bank` is the recorded guitar where the caller holds it (null: the string model plays the chords).
 *
 * What goes wrong costs as little as it can: chords that cannot be rendered leave a guide of voice and
 * click, which is still enough to listen to; a guide that cannot be made at all is the scored track,
 * so a screen waiting for it has something to play. Only a scored track that cannot be made throws.
 */
export function renderSungTracks(job: SungJob, bank: SampleBank | null): SungTracks {
  const { chart, level, sampleRate } = job
  const scored = renderScoredTrack(chart, sampleRate)
  const audio = encodeWav(scored, sampleRate)
  try {
    // The scored track is already in its file, so the guide is built on the same samples: the click
    // and the cues are rendered once, and no second copy of a whole song is held.
    const voiced = addMelody(scored, chart, level, sampleRate)
    const stem = chordStem(job.chords, sampleRate, bank)
    return { audio, guide: encodeWav(stem ? mixChords(voiced, stem, sampleRate) : voiced, sampleRate) }
  } catch {
    return { audio, guide: audio }
  }
}

/** The strummed chords alone, or null when there are none or they cannot be rendered. */
function chordStem(chords: Chart | null, sampleRate: number, bank: SampleBank | null): Float32Array | null {
  if (!chords) return null
  try {
    return renderChartBacking(chords, { sampleRate, ...CHORD_STEM, bank })
  } catch {
    return null
  }
}
