/**
 * A song to sing, made ready for one run. Nothing is stored: a song is arranged for the singer's key
 * and rendered when it is opened, and the last few results are kept in memory.
 *
 * What the two tracks are and how they are made is in `tracks.ts`, which is all a worker needs of a
 * song. This file knows what a run is: which song, in whose key, at which level, and where the last
 * few are kept. There are two ways to a run, and they give the same run, byte for byte:
 *
 * - `prepareVocalRun` is what a screen uses. The arrangement is made here, because the screen draws
 *   it; every sound of the run is then one job for the worker (`renderSungAudio` in `guitar.ts`), so
 *   the page keeps answering while the song is made ready.
 * - `vocalRun` makes the scored track at once, on the thread that asks. It is for tests, and for
 *   anything that needs the arrangement and the scored track in the same breath.
 */
import { renderChartVoiced, renderSungAudio } from '../../audio/guitar'
import { encodeWav, SYNTH_SAMPLE_RATE } from '../../audio/synth'
import { VOICE_SYNTH_VERSION } from '../../audio/voice'
import type { Chart } from '../../chart/types'
import type { RangeEdges } from '../../music/keys'
import { accompanimentChart, arrange, songKey, vocalRevision, wholeShift, type ArrangeOptions } from './arrange'
import { levelIndex, lineIndex } from './levels'
import { addMelody, CHORD_STEM, mixChords, renderGuideVoice, renderScoredTrack } from './tracks'
import { VOCAL_TUNES } from './tunes'
import type { VocalSong } from './types'

export { renderGuideVoice, renderScoredTrack }

/**
 * Adds the strummed chords, in place. They are rendered by the guitar's own job (off the main thread
 * where there is a worker). If that fails the track comes back as it was: voice and click alone are
 * still enough to listen to.
 */
async function withChords(track: Float32Array, song: VocalSong, options: ArrangeOptions, sampleRate: number): Promise<Float32Array> {
  let chords: Float32Array
  try {
    chords = (await renderChartVoiced(accompanimentChart(song, options.shift, options.level, options.onlyLine), { sampleRate, ...CHORD_STEM })).samples
  } catch {
    return track
  }
  return mixChords(track, chords, sampleRate)
}

/** The guide track: `renderGuideVoice` with the chords strummed under it. A failed chord render does not reject it. */
export function renderGuideTrack(song: VocalSong, options: ArrangeOptions, sampleRate = SYNTH_SAMPLE_RATE): Promise<Float32Array> {
  return withChords(renderGuideVoice(arrange(song, options), options.level, sampleRate), song, options, sampleRate)
}

/** Everything a screen needs to run one song at one level in one key. */
export interface VocalRun {
  /** `${id}:${revision}:${shift}:${level}:${VOICE_SYNTH_VERSION}`, with `:line${n}` after it for one line alone. */
  key: string
  song: VocalSong
  shift: number
  level: number
  onlyLine?: number
  chart: Chart
  /** The scored track as a WAV, ready at once. */
  audio: Blob
  /** The guide track as a WAV, when it is ready. Never rejects: without its chords it is voice and click. */
  guide: Promise<Blob>
}

/** How many runs are kept: the level being sung, and the ones just left for another level or key. */
const KEPT_RUNS = 3
/** Most recently used last. */
const kept: VocalRun[] = []
/** Runs that `prepareVocalRun` is making at this moment, by key: asked for again, the same one is waited for. */
const making = new Map<string, Promise<VocalRun>>()

function runKey(song: VocalSong, shift: number, level: number, onlyLine: number | undefined): string {
  const key = `${song.id}:${vocalRevision(song)}:${shift}:${level}:${VOICE_SYNTH_VERSION}`
  return onlyLine === undefined ? key : `${key}:line${onlyLine}`
}

/** What was asked for, as the arrangement reads it (it may be out of range or not a whole number), and the name of that run. */
function exactly(song: VocalSong, options: ArrangeOptions): { exact: ArrangeOptions; key: string } {
  const shift = wholeShift(options.shift)
  const level = levelIndex(options.level)
  const onlyLine = options.onlyLine === undefined ? undefined : lineIndex(song, options.onlyLine)
  return { exact: { shift, level, onlyLine }, key: runKey(song, shift, level, onlyLine) }
}

/** The kept run of this name, now the one used last; undefined when it is not in memory. */
function keptRun(key: string): VocalRun | undefined {
  const found = kept.findIndex((run) => run.key === key)
  if (found < 0) return undefined
  const [run] = kept.splice(found, 1)
  kept.push(run)
  return run
}

function keep(run: VocalRun): VocalRun {
  kept.push(run)
  if (kept.length > KEPT_RUNS) kept.shift()
  return run
}

function runOf(key: string, song: VocalSong, exact: ArrangeOptions, chart: Chart, audio: Blob, guide: Promise<Blob>): VocalRun {
  const { shift, level, onlyLine } = exact
  return { key, song, shift, level, ...(onlyLine === undefined ? {} : { onlyLine }), chart, audio, guide }
}

/**
 * The arrangement and its two tracks for one run, from memory when the same run was opened a moment
 * ago. The same object comes back for the same song, key, level and line, so a screen that asks again
 * on every render does not restart the Player. The scored track is made at once, on this thread; the
 * guide is started here and arrives later.
 *
 * A screen uses `prepareVocalRun` instead: a whole song takes this thread long enough to be felt.
 */
export function vocalRun(song: VocalSong, options: ArrangeOptions): VocalRun {
  const { exact, key } = exactly(song, options)
  const found = keptRun(key)
  if (found) return found
  const chart = arrange(song, exact)
  const scored = renderScoredTrack(chart)
  const audio = encodeWav(scored, SYNTH_SAMPLE_RATE)
  // The guide starts from a copy of the scored track, so the click and the cues are rendered once.
  const guide = withChords(addMelody(scored.slice(), chart, exact.level, SYNTH_SAMPLE_RATE), song, exact, SYNTH_SAMPLE_RATE)
    .then((pcm) => encodeWav(pcm, SYNTH_SAMPLE_RATE))
    // Whatever went wrong, a screen waiting for the guide gets something to play: the click and the cues.
    .catch(() => audio)
  return keep(runOf(key, song, exact, chart, audio, guide))
}

/** The chords under a run, or null when they cannot be arranged: the guide is then voice and click alone. */
function chordsOf(song: VocalSong, exact: ArrangeOptions): Chart | null {
  try {
    return accompanimentChart(song, exact.shift, exact.level, exact.onlyLine)
  } catch {
    return null
  }
}

/**
 * The same run as `vocalRun` gives, handed out when both of its tracks exist, and made without
 * holding up the page: only the arrangement is made on this thread (the screen needs it), and the
 * click, the cues, the guide voice, the chords, the mix and both WAV files are one job for the worker.
 * Where there is no worker, or it fails, that job is done on this thread by the very same function
 * (see `renderSungAudio`), so the two tracks are the same files either way.
 *
 * It shares its memory with `vocalRun`: the same object comes back for the same song, key, level and
 * line, whichever of the two made it, and a run that is being made is not started a second time.
 * It rejects when the arrangement or the scored track cannot be made (an old phone can run out of
 * memory for a long song); nothing of a failed run is kept.
 */
export function prepareVocalRun(song: VocalSong, options: ArrangeOptions): Promise<VocalRun> {
  const { exact, key } = exactly(song, options)
  const found = keptRun(key)
  // One made the other way may still be waiting for its guide.
  if (found) return found.guide.then(() => found)
  const underWay = making.get(key)
  if (underWay) return underWay
  const made = Promise.resolve()
    .then(() => {
      const chart = arrange(song, exact)
      return renderSungAudio({ chart, chords: chordsOf(song, exact), level: exact.level, sampleRate: SYNTH_SAMPLE_RATE }).then(({ audio, guide }) => {
        // If the same run was made the other way in the meantime, that one is the run: there is one object
        // for a key. Its guide may still be on its way, and a run is not handed out before both tracks exist.
        const run = keptRun(key) ?? keep(runOf(key, song, exact, chart, audio, Promise.resolve(guide)))
        return run.guide.then(() => run)
      })
    })
    .finally(() => making.delete(key))
  making.set(key, made)
  return made
}

/** What places a song for one singer: their range, and their own "Lower" or "Higher" for this song. */
export interface SingerKey {
  /**
   * The singer's range. The screens always give one (the stored range, else the starting range of a
   * lower voice). Left out, the song stays where it is written and is said to fit: no screen asks so.
   */
  range?: RangeEdges
  /** Semitones, -3 to 3; absent = the key chosen for the range. */
  nudge?: number
}

/**
 * The run of a stored song for one singer, by the bundled id of the song. `fits` is false when the song
 * is wider than the range; the run is then where the song would sit most evenly, for a screen that
 * shows it, and must not be sung. Null for an id that is not a song to sing.
 */
export function vocalRunFor(builtinId: string | undefined, singer: SingerKey, level: number, onlyLine?: number): { run: VocalRun; fits: boolean } | null {
  const song = VOCAL_TUNES.find((s) => s.id === builtinId)
  if (!song) return null
  const { shift, fits } = songKey(song, singer.range, singer.nudge)
  return { run: vocalRun(song, { shift, level, onlyLine }), fits }
}

/**
 * `vocalRunFor`, made the way a screen needs it (see `prepareVocalRun`): the run when both of its
 * tracks exist, with every sound of it made off this thread where there is a worker.
 */
export async function prepareVocalRunFor(builtinId: string | undefined, singer: SingerKey, level: number, onlyLine?: number): Promise<{ run: VocalRun; fits: boolean } | null> {
  const song = VOCAL_TUNES.find((s) => s.id === builtinId)
  if (!song) return null
  const { shift, fits } = songKey(song, singer.range, singer.nudge)
  return { run: await prepareVocalRun(song, { shift, level, onlyLine }), fits }
}
