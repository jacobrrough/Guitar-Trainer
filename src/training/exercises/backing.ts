import { renderChartAudio } from '../../audio/guitar'
import { renderDrums } from '../../audio/synth'
import { renderVoiceNotes } from '../../audio/voice'
import type { Chart } from '../../chart/types'
import { BACKING_SAMPLE_RATE } from '../constants'
import type { GeneratedExercise } from '../types'

/**
 * Generators return `backing: null` (cheap, synchronous, test-friendly); the UI adds audio right
 * before a block starts.
 *
 * `backing` is the click track only: it is what plays while the microphone scores, so a phone
 * speaker cannot feed the part back into the mic and score itself. The guide (the part played on the
 * guitar over the click, for listening) is rendered separately by `renderExerciseGuide`, because it
 * needs the recorded guitar, which loads asynchronously; `wantsGuide` says whether to make one (not
 * for tests).
 *
 * A sung exercise (`chart.voice`) follows the same rule with one addition: its scored track also
 * carries the cues, the notes the app sings in the singer's rests (a starting note, its turn of a
 * call and answer). The scorer gives no credit while a cue sounds, and a cue ends a beat before the
 * singer comes in. The notes the singer is asked for are never on the scored track: sung by the app,
 * they would score every one of themselves. They are on the guide only.
 *
 * And not even there for an exercise about memory or independence (`chart.voice.unaided`: a tune sung
 * back with its notes hidden, a scale sung "with only the click"). With headphones on the guide starts
 * switched on, and it would sing every one of those notes into the singer's ear, under words that say
 * the opposite, and the Coach would rate the skill from rounds sung along with it. Such an exercise
 * gets no guide at all, whoever asks: an exercise has no chords, so a guide without the answers would
 * be the scored track again, and without a guide track the player shows no guide switch.
 */
export function renderExerciseBacking(exercise: GeneratedExercise, options: { guide?: boolean } = {}): GeneratedExercise {
  const backing = exercise.chart.voice ? voiceScoredTrack(exercise.chart, BACKING_SAMPLE_RATE) : renderDrums(exercise.chart, { sampleRate: BACKING_SAMPLE_RATE })
  const wantsGuide = (options.guide ?? true) && !exercise.chart.voice?.unaided
  return { ...exercise, backing, guide: null, wantsGuide, backingSampleRate: BACKING_SAMPLE_RATE }
}

/**
 * The exercise played on the guitar over its click track, at the exercise's sample rate. For a sung
 * exercise: its scored track with the answers sung by the guide voice as well, and no chords.
 */
export function renderExerciseGuide(exercise: GeneratedExercise): Promise<Float32Array> {
  const sampleRate = exercise.backingSampleRate || BACKING_SAMPLE_RATE
  if (exercise.chart.voice) return Promise.resolve(voiceGuideTrack(exercise.chart, sampleRate))
  return renderChartAudio(exercise.chart, { sampleRate, plucks: true, click: true })
}

/** Click plus cues: what a sung exercise sounds like while the microphone scores. */
function voiceScoredTrack(chart: Chart, sampleRate: number): Float32Array {
  const track = renderDrums(chart, { sampleRate })
  const cues = renderVoiceNotes(chart.voice?.cues ?? [], { sampleRate, length: track.length })
  for (let i = 0; i < track.length; i++) track[i] += cues[i]
  return track
}

/**
 * The scored track with the singer's notes sung too. The answers are rendered apart from the cues and
 * added: the guide voice is one voice, and in one pass a note that follows a cue closely would cut it.
 *
 * An unaided chart has no guide (`renderExerciseBacking`). Should one be asked for all the same, it is
 * the scored track and nothing more: the singer's notes are never sung for them.
 */
function voiceGuideTrack(chart: Chart, sampleRate: number): Float32Array {
  const track = voiceScoredTrack(chart, sampleRate)
  if (chart.voice?.unaided) return track
  const answers = renderVoiceNotes(chart.notes, { sampleRate, length: track.length })
  for (let i = 0; i < track.length; i++) track[i] += answers[i]
  return track
}
