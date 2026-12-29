/**
 * What a singer is told after a run: one line with the count of notes, and at most one tip.
 *
 * A sung result has no timing line. The tracker measures when a note was first on pitch, but being a
 * little behind the click is not what a singer needs to hear about: the notes are. So the line is the
 * count, and the tip is chosen from the reasons the tracker kept for each note (`VoiceFeedback`).
 *
 * The words follow docs/SINGING.md §10. The app never asks for more voice: a note that was not heard
 * means the phone is too far away. Nothing is "wrong", and no number a beginner cannot use (cents,
 * shares) reaches the screen.
 */
import type { VoiceChart } from '../../../chart/types'
import type { ScoreSummary } from '../scoring'
import { voiceFeedbackOf, type NoteReason, type VoiceFeedback } from './voiceTracker'

export const VOICE_TIPS = {
  silent: 'We could not hear you there. Move the phone a little closer.',
  low: 'A little under the note. Think a bit higher and try again.',
  high: 'A little over the note. Sing softer and let it settle.',
  unsteady: 'You were close to the notes. Hold each one a little longer and keep it steady.',
  slid: 'You slid up to the notes. Hear the note first, then start right on it.',
  slideLow: 'Part of the slide came out under the note. That is fine. Stop where it is easy.',
  octaveLower: 'You sang it an octave lower. That counts.',
  octaveHigher: 'You sang it an octave higher. That counts.',
} as const

/**
 * What is left to do after a run in which every note counted and the run was still not a clean one:
 * too few of the notes were right in the middle, or held long enough. Without it "4 of 4 notes"
 * followed by "a step easier", or by no next level, is a riddle. In the words the lessons use for the
 * screen: the dot is the voice, a bar is a note. A song card and an exercise card say it alike; each
 * asks its own question about "clean" (the song page: is the level done well; a round: would the Coach
 * move up), so the question is theirs and only the sentence lives here.
 */
export const VOICE_CLOSER = 'Next, keep your dot in the middle of each bar, right to the end.'

/**
 * The same, where the notes stay hidden until they are sung (`hideAnswers`: a tune echoed by ear). The
 * bar of such a note is drawn only once the note has been judged, so there is no bar to keep a dot in
 * the middle of. What this singer has to go by is the app's own turn: the same notes, each as long.
 */
export const VOICE_CLOSER_BY_EAR = 'Next, land right on each note and hold it as long as the app did.'

/** Whether every note of a run counted, and there was at least one: only then is the closer what is left to say. */
export function everyNoteCounted(run: Pick<ScoreSummary, 'perfects' | 'goods' | 'misses'>): boolean {
  return run.misses === 0 && run.perfects + run.goods > 0
}

/**
 * The reasons a note did not count, in the order they are spoken of when two cost the same number of
 * notes: first what the singer can do nothing about by singing differently (the phone did not hear),
 * then under, over, and last the vaguest one.
 */
const MISSED: readonly Exclude<NoteReason, 'slid'>[] = ['silent', 'low', 'high', 'unsteady']

/** Sliding up to notes is worth a word when at least this many notes, and this share of the notes that counted, began under. */
const SLID_NOTES = 2
const SLID_SHARE = 0.25

/** What the caller knows about what comes after the run the tip is for. */
export interface TipOptions {
  /**
   * false where no other go follows: a task of a check is sung once, and its card would otherwise say
   * "try again" under a task that is already done, also one that went well. Default true: the tip reads
   * as it always did.
   */
  anotherGo?: boolean
}

/** How a tip ends when it asks for another go. */
const AND_TRY_AGAIN = ' and try again.'

/** The same tip for a run that has no other go after it: the advice stays, the asking goes, and the sentence is closed. */
function withoutAnotherGo(tip: string): string {
  return tip.endsWith(AND_TRY_AGAIN) ? `${tip.slice(0, -AND_TRY_AGAIN.length)}.` : tip
}

/** "You were on the note for 5 of 8 notes." */
export function voiceResultLine(run: { hits: number; notes: number }): string {
  return `You were on the note for ${run.hits} of ${run.notes} ${run.notes === 1 ? 'note' : 'notes'}.`
}

/**
 * One tip for the run, or none.
 *
 * What cost the most notes comes first. When no note was lost, a habit of sliding up to the notes is
 * worth a word; and a singer who sang everything in another octave is told that this counts, because
 * the dot was on the bars all along and they may wonder.
 *
 * `voice` is the chart's own word about itself (`chart.voice`). On a chart of slides (`glide`) the
 * singer is asked to slide up to the notes, so sliding is never what the tip is about. And a note
 * that came out under is not something to mend there: the lesson tells the singer to end a slide
 * where the throat tightens ("A lower top is fine"), so the one exercise that goes looking for the
 * top of the voice must never answer with "think a bit higher and try again". It says that this is
 * fine, in words that are true whichever note of the slide was under.
 *
 * `options.anotherGo: false` says that the run is not sung again: the tip is chosen as ever, and does
 * not end by asking for another go.
 */
export function voiceTip(feedback: VoiceFeedback, voice?: Pick<VoiceChart, 'glide'>, options: TipOptions = {}): string | null {
  const tip = tipFor(feedback, voice)
  return tip !== null && options.anotherGo === false ? withoutAnotherGo(tip) : tip
}

function tipFor(feedback: VoiceFeedback, voice: Pick<VoiceChart, 'glide'> | undefined): string | null {
  let worst: Exclude<NoteReason, 'slid'> | null = null
  for (const reason of MISSED) {
    const count = feedback.reasons[reason]
    if (count > 0 && (worst === null || count > feedback.reasons[worst])) worst = reason
  }
  if (worst === 'low' && voice?.glide) return VOICE_TIPS.slideLow
  if (worst) return VOICE_TIPS[worst]
  if (!voice?.glide && feedback.reasons.slid >= SLID_NOTES && feedback.reasons.slid >= SLID_SHARE * feedback.hits) return VOICE_TIPS.slid
  // (The octave is only ever other than 0 when notes counted: it is the octave they were sung in.)
  if (feedback.octave <= -1) return VOICE_TIPS.octaveLower
  if (feedback.octave >= 1) return VOICE_TIPS.octaveHigher
  return null
}

/**
 * The result line and the tip of a sung run, from the summary the player hands to `onFinished` and
 * the chart that was sung (`chart.voice`). A summary that carries no feedback (it was put together
 * from a stored result) still gets its line. `options` are the tip's (`voiceTip`).
 */
export function voiceResultCopy(summary: ScoreSummary, voice?: Pick<VoiceChart, 'glide'>, options: TipOptions = {}): { line: string; tip: string | null } {
  const feedback = voiceFeedbackOf(summary)
  if (!feedback) return { line: voiceResultLine({ hits: summary.perfects + summary.goods, notes: summary.perfects + summary.goods + summary.misses }), tip: null }
  return { line: voiceResultLine(feedback), tip: voiceTip(feedback, voice, options) }
}
