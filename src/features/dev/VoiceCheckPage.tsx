import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { getSettings, updateSettings } from '../../app/settings'
import { encodeWav } from '../../audio/synth'
import { groupNotes } from '../../chart/events'
import type { Chart } from '../../chart/types'
import { Button } from '../../components/ui'
import { COURSE } from '../../lessons/course'
import { finishLesson } from '../../lessons/finish'
import { lessonDrillExercise } from '../../lessons/material'
import { patchLessonProgress } from '../../lessons/store'
import { DEFAULT_RANGES, defaultRange } from '../../music/keys'
import { completeFirstSteps, getOrCreateTodaySession, recordLessonDrill, skipPlacement, startFirstSteps } from '../../training/coach'
import { renderExerciseBacking } from '../../training/exercises/backing'
import { DEFAULT_TUNING } from '../../training/exercises/builder'
import { exerciseParams, generateExercise } from '../../training/exercises/index'
import { courseFor, skillById } from '../../training/instruments'
import { attemptPerformance } from '../../training/performance'
import { profileStored } from '../../training/store'
import type { AttemptResult, GeneratedExercise, InstrumentId } from '../../training/types'
import { saveVoiceRange } from '../../training/voiceProfile'
import { initialWizardState, toSetup, toVoiceSetup, voiceSettings, type WizardState } from '../onboarding/wizardState'
import { NotCountedCard } from '../play/NotCountedCard'
import { Player } from '../play/Player'
import { runVerdict, type RunVerdict } from '../play/runVerdict'
import type { ScoreSummary } from '../play/scoring'
import { useExerciseGuide } from '../play/useExerciseGuide'
import { voiceResultCopy } from '../play/voice/voiceCopy'

/** The skill whose first step is sung here: one note at a time, listened to and sung back. */
const CHECK_SKILL = 'voice.pitch.match'

/**
 * One round of the skill's first step in the "Lower voice" starting range, with its scored track
 * (click and starting notes). Built by the same calls as a block of the daily plan, with nothing
 * that changes from day to day, so that the takes of the browser check
 * (src/features/play/voice/e2eVoiceFixtures.test.ts, which builds it by these calls too) fit it.
 */
function buildCheck(): { exercise: GeneratedExercise; audio: Blob } {
  const skill = skillById(CHECK_SKILL)
  if (!skill) throw new Error(`No skill ${CHECK_SKILL}`)
  const generatorId = skill.generators[0]
  const params = exerciseParams(skill, generatorId, skill.startTempo, { step: 0, bars: 8, ...DEFAULT_RANGES.lower })
  const exercise = renderExerciseBacking(generateExercise(skill, generatorId, params, DEFAULT_TUNING), { guide: true })
  if (!exercise.backing) throw new Error('The check exercise has no sound')
  return { exercise, audio: encodeWav(exercise.backing, exercise.backingSampleRate) }
}

/**
 * What a take of the browser check has to fit: every note to sing, then every note the app sings
 * first, each as pitch (MIDI number), start and length in seconds. The fixture writer puts the same
 * line in its index (`chartOf` there, to the letter) and the check compares the two: the exercise's id
 * names how it was asked for, not which notes came out, so a build with other notes than the takes
 * would pass for the same exercise by its id.
 */
function chartOf(chart: Chart): string {
  const mark = (n: { midi: number; time: number; duration: number }) => `${n.midi}@${n.time.toFixed(2)}+${n.duration.toFixed(2)}`
  return [...chart.notes.map(mark), 'after', ...(chart.voice?.cues ?? []).map(mark)].join(' ')
}

/** What the singer of `CheckSeeds.singer` answered in the set-up. Whatever is left out is what the set-up starts with. */
export interface SingerSeed {
  /** "Have you sung before?": never, a little, or often (which ends the first steps on the spot). Default never. */
  experience?: 'new' | 'some' | 'played'
  /** The starting notes picked in the range finder. Default the lower voice. */
  voice?: keyof typeof DEFAULT_RANGES
  goalSongId?: string
  /** "Are you wearing headphones?". Default no. */
  headphones?: boolean
  /**
   * The id of a singing lesson that was left just before its song: the lessons before it are finished,
   * its cards are read and its practice round is marked as done. Opened again, it offers "Sing the song".
   * Only the marks of the lesson are written: no round is stored for it, because none was sung.
   */
  atSongOf?: string
}

/**
 * Learners in a known state, for the browser check (e2e/singer.mjs). It walks the singing side part by
 * part, each part on a fresh device, so that one part that fails does not take the others with it; a
 * part that starts in the middle (a singer who is set up, with a guitar learner beside them) asks for
 * that state here instead of walking the set-up again.
 *
 * Every row is written by the function the screens themselves call, in the order the screens call
 * them, so a seeded device holds what a device holds that was tapped through. One thing is made up:
 * the result of the guitar learner's one practice round, because nobody plays it (see `cleanRound`).
 *
 * A seed is for an empty side and refuses any other (`onlyWhereNobodyIs`): the page is hidden, but it
 * is the one the owner opens on a real phone, where a learner is stored.
 */
export interface CheckSeeds {
  /**
   * A guitar learner: through the set-up, one practice round of the first lesson stored, the course left,
   * and today's plan made. Rejects, having written nothing, on a device that has a guitar learner.
   */
  guitarist(): Promise<void>
  /**
   * A singer who has been through the singing set-up, with the app switched to singing. Rejects, having
   * written nothing and with the switch where it was, on a device that has a singing profile.
   */
  singer(setup?: SingerSeed): Promise<void>
}

declare global {
  interface Window {
    /** There while /voice-check is on screen, and at no other time. */
    __voiceCheck?: CheckSeeds
  }
}

/**
 * A round in which every note counted and was on time, as the player hands a round over. Nobody played
 * it: the guitar learner of the check is there to have rows that singing must leave alone, and the rows
 * are written by the Coach from this exactly as it writes them from a played round.
 */
function cleanRound(exercise: GeneratedExercise): AttemptResult {
  const notes = groupNotes(exercise.chart.notes).length
  const tempo = exercise.params.tempo
  return {
    perfects: notes,
    goods: 0,
    misses: 0,
    total: notes,
    timingMedianMs: 0,
    timingStdevMs: 12,
    coverage: 1,
    durationSec: exercise.chart.duration,
    playedTempo: tempo,
    targetTempo: tempo,
    speed: 1,
    chordScoring: 'chroma',
  }
}

/**
 * A seed runs the set-up with made-up answers. Run on a device that already has that learner it would
 * write over what a person did: their answers go back to the set-up's defaults, the guitar course is
 * ended, and a round nobody played is rated. So each seed asks first, and stops before its first write.
 * The stored row is asked (`profileStored`), not a profile read through `peekProfile`, which is there
 * for every device.
 */
async function onlyWhereNobodyIs(instrument: InstrumentId): Promise<void> {
  if (!(await profileStored(instrument))) return
  throw new Error(`This device already has a ${instrument === 'voice' ? 'singing profile' : 'guitar learner'}. The check seeds a learner only where there is none.`)
}

async function seedGuitarist(): Promise<void> {
  await onlyWhereNobodyIs('guitar')
  // The guitar set-up, answered "Never", every other question left as it stands.
  await startFirstSteps(toSetup({ ...initialWizardState(true), experience: 'new' }))
  // One practice round of the first lesson that has one, stored as the lesson screen stores it.
  const lesson = COURSE.find((l) => l.drill)
  if (!lesson?.drill) throw new Error('The guitar course has no practice round')
  const round = lessonDrillExercise(lesson, DEFAULT_TUNING)
  await recordLessonDrill(lesson.drill.skillId, round, cleanRound(round), getSettings())
  // "I have played before" on Today, then "Skip, start from the basics": the course ends, and Today plans the day.
  await completeFirstSteps()
  await skipPlacement()
  await getOrCreateTodaySession({ settings: getSettings() })
}

async function seedSinger({ experience = 'new', voice = 'lower', goalSongId, headphones = false, atSongOf }: SingerSeed = {}): Promise<void> {
  await onlyWhereNobodyIs('voice')
  const now = Date.now()
  // As the set-up does it: the range finder stores the easy notes the moment they are picked, the
  // answers are stored when the set-up ends, and only then is the app switched to singing.
  const stored = await saveVoiceRange(defaultRange(voice, now), now)
  const answers: WizardState = { ...initialWizardState(true, 'voice'), experience, goalSongId, headphones, range: stored.range ?? null }
  await startFirstSteps(toVoiceSetup(answers), now, 'voice')
  updateSettings(voiceSettings(answers))
  if (atSongOf === undefined) return
  // The marks the lesson screens store on the way: each lesson before this one finished, then this
  // one's cards read and its practice round passed.
  const course = courseFor('voice')
  const at = course.findIndex((lesson) => lesson.id === atSongOf)
  if (at < 0 || !course[at].play) throw new Error(`No singing lesson with a song is called ${atSongOf}`)
  for (const lesson of course.slice(0, at)) await finishLesson(lesson.id, now)
  await patchLessonProgress(atSongOf, { learnSeen: true, drillDone: true, startedAt: now })
}

/**
 * The seeds as the page hands them to the browser check. Exported for their test alone, which has to
 * call them where no page is drawn; nothing in the app reads this but the page below.
 */
// oxlint-disable-next-line react/only-export-components
export const CHECK_SEEDS: CheckSeeds = { guitarist: seedGuitarist, singer: seedSinger }

interface Finished {
  summary: ScoreSummary
  result: AttemptResult
  verdict: RunVerdict
}

/** The verdict in a checker's words; the test id beside it carries the verdict itself. */
const VERDICT_WORDS: Record<RunVerdict, string> = {
  counted: 'this run counts',
  unscored: 'nothing was scored',
  bleed: 'the app heard its own sound',
  partial: 'practice only',
}

/**
 * What the run came to, in one line that is there for every run, counted or not. `data-accuracy` is
 * what the Coach would make of the round (a note that is on the note but not spot on counts for less
 * than one): a number for whoever checks, which is why it is not among the words.
 */
function Readout({ run }: { run: Finished }) {
  return (
    <p className="w-full text-xs text-muted" data-testid="voice-check-result" data-verdict={run.verdict} data-accuracy={attemptPerformance(run.result).acc.toFixed(3)}>
      <span data-testid="voice-check-hits">{run.summary.perfects + run.summary.goods}</span> of <span data-testid="voice-check-total">{run.summary.total}</span> notes on pitch ·{' '}
      <span data-testid="voice-check-verdict">{VERDICT_WORDS[run.verdict]}</span>
    </p>
  )
}

/**
 * A hidden page for checking the singing side by itself, apart from its screens: one sung exercise in
 * the real player, with the real tracker, lanes, guide switch and "not counted" cards, and the result
 * on the page. The route is only there on a device that stored the preview key, before the release and after
 * it (see main.tsx).
 *
 * It is what the browser check sings into (e2e/singer.mjs), and it serves for the first checks on a
 * real phone (docs/SINGING.md §11: staying silent on a bare speaker, the guide without headphones).
 * No attempt, session or profile is read or written by the page itself. Only the player's own setting
 * can change, as on every screen: it turns "I use headphones" off when it hears the guide through the
 * microphone. While the page is up it also offers the browser check its seeded learners (`CheckSeeds`),
 * which write only when they are called, and only on a device that has no such learner yet.
 */
export function VoiceCheckPage() {
  const navigate = useNavigate()
  useEffect(() => {
    window.__voiceCheck = CHECK_SEEDS
    return () => {
      delete window.__voiceCheck
    }
  }, [])
  const { exercise, audio } = useMemo(() => buildCheck(), [])
  // Rendered after the page has opened, as on every screen that plays an exercise: the player gets
  // the guide track a moment late and has to put its switch where it starts.
  const { guide } = useExerciseGuide(exercise)
  const [round, setRound] = useState(0)
  const [done, setDone] = useState<Finished | null>(null)
  const again = () => {
    setDone(null)
    setRound((r) => r + 1)
  }

  let overlay = null
  if (done && done.verdict !== 'counted') {
    overlay = (
      <NotCountedCard verdict={done.verdict} instrument="voice" onRetry={again}>
        <Readout run={done} />
      </NotCountedCard>
    )
  } else if (done) {
    const copy = voiceResultCopy(done.summary, exercise.chart.voice)
    overlay = (
      <div className="absolute inset-0 flex items-center justify-center overflow-y-auto bg-bg/85 p-4">
        <div className="w-full max-w-md rounded-2xl border border-line bg-panel p-5 text-center shadow-xl sm:p-6">
          <h2 className="text-lg font-semibold" data-testid="voice-check-line">
            {copy.line}
          </h2>
          {copy.tip && (
            <p className="mt-2 text-sm text-muted" data-testid="voice-check-tip">
              {copy.tip}
            </p>
          )}
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button variant="primary" onClick={again} data-testid="voice-check-again">
              Sing it again
            </Button>
            <Readout run={done} />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div data-testid="voice-check" data-exercise={exercise.id} data-chart={chartOf(exercise.chart)}>
      <Player
        mode="exercise"
        title="Voice check"
        subtitle={exercise.title}
        chart={exercise.chart}
        notes={exercise.chart.notes}
        audio={audio}
        guideAudio={guide}
        backingIsClick
        playedTempo={exercise.params.tempo}
        targetTempo={exercise.params.tempo}
        readyHint={exercise.instructions}
        resetKey={round}
        resultsOverlay={overlay}
        onExit={() => navigate('/')}
        onFinished={(summary: ScoreSummary, result: AttemptResult) => setDone({ summary, result, verdict: runVerdict(summary, result) })}
      />
    </div>
  )
}
