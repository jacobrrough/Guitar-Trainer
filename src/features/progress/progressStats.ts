import { instrumentOf } from '../../training/instruments'
import { effectiveRating, masteryBand, stepWithin } from '../../training/learner'
import { CATEGORY_LABELS } from '../../training/skills'
import type { Attempt, InstrumentId, LearnerModel, SkillCategory, SkillDef, SkillState, TestRecord } from '../../training/types'

const CATEGORY_ORDER: SkillCategory[] = ['fretting', 'picking', 'chords', 'lead', 'timing', 'ear']

/**
 * Where each category stands on a page: the guitar's six in the order they were always drawn, then the
 * three of singing. A record over every category, so a new one cannot be added without a place here
 * (it would otherwise have no card on the skill map, and its skills would be nowhere).
 */
const CATEGORY_RANK: Record<SkillCategory, number> = { fretting: 0, picking: 1, chords: 2, lead: 3, timing: 4, ear: 5, pitch: 6, range: 7, breath: 8 }

/**
 * The categories a list of skills has, each once, in the order the app shows them. The skill map and
 * the summaries take their cards from this, so they show the instrument whose skills they are given
 * and can never draw an empty card for the other one.
 */
export function categoriesOf(skills: Pick<SkillDef, 'category'>[]): SkillCategory[] {
  return [...new Set(skills.map((s) => s.category))].sort((a, b) => CATEGORY_RANK[a] - CATEGORY_RANK[b])
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Local midnight of the Monday of the week containing `time`. */
function mondayOf(time: number): Date {
  const d = new Date(time)
  const back = (d.getDay() + 6) % 7
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back)
}

/** Minutes practised per local week (Monday start), oldest first, ending with the week containing `now`. */
export function weeklyMinutes(attempts: Attempt[], now: number, weeks = 8): { weekStart: string; minutes: number }[] {
  const current = mondayOf(now)
  const buckets: { start: Date; weekStart: string; minutes: number }[] = []
  for (let i = weeks - 1; i >= 0; i--) {
    const start = new Date(current.getFullYear(), current.getMonth(), current.getDate() - i * 7)
    buckets.push({ start, weekStart: dayKey(start), minutes: 0 })
  }
  const index = new Map(buckets.map((b, i) => [b.weekStart, i]))
  for (const a of attempts) {
    // A run in which the microphone heard the app's own playing was not practice that counted.
    if (a.bleed) continue
    const i = index.get(dayKey(mondayOf(a.at)))
    if (i !== undefined) buckets[i].minutes += a.durationSec / 60
  }
  return buckets.map(({ weekStart, minutes }) => ({ weekStart, minutes }))
}

export function ratingSeries(attempts: Attempt[], skillId: string): { at: number; rating: number }[] {
  return attempts
    .filter((a) => a.skillId === skillId && a.ratingAfter !== undefined)
    .map((a) => ({ at: a.at, rating: a.ratingAfter as number }))
    .sort((a, b) => a.at - b.at)
}

/**
 * Per category: how its skills stand. `order` is the categories to report, in that order; left out it
 * is the guitar's six, as before singing existed (`categoriesOf(skills)` gives an instrument's own).
 * Only the skills given are counted, whatever else the model holds.
 */
export function categorySummary(
  model: LearnerModel,
  skills: SkillDef[],
  now: number,
  order: SkillCategory[] = CATEGORY_ORDER,
): {
  category: SkillCategory
  label: string
  mean: number
  mastered: number
  total: number
}[] {
  const result: {
    category: SkillCategory
    label: string
    mean: number
    mastered: number
    total: number
  }[] = []
  for (const category of order) {
    const list = skills.filter((s) => s.category === category)
    if (list.length === 0) continue
    const ratings = list.map((s) => {
      const st = model.skills[s.id]
      return st ? effectiveRating(st, now) : 0
    })
    result.push({
      category,
      label: CATEGORY_LABELS[category],
      mean: ratings.reduce((sum, r) => sum + r, 0) / ratings.length,
      mastered: ratings.filter((r) => masteryBand(r) === 'mastered').length,
      total: list.length,
    })
  }
  return result
}

/**
 * The numbers of the "Skills" tile: how many of the given skills are mastered, how many solid, and how
 * many there are. A learner model can hold states the list does not name (the other instrument's on a
 * mixed model, a retired skill): those are not counted.
 */
export function bandCounts(model: Pick<LearnerModel, 'skills'>, skills: Pick<SkillDef, 'id'>[], now: number): { mastered: number; solid: number; total: number } {
  let mastered = 0
  let solid = 0
  for (const skill of skills) {
    const st = model.skills[skill.id]
    const band = masteryBand(st ? effectiveRating(st, now) : 0)
    if (band === 'mastered') mastered++
    else if (band === 'solid') solid++
  }
  return { mastered, solid, total: skills.length }
}

/**
 * The small line under a skill's bar that says how far its practice has come; null when there is nothing to say.
 *
 * A skill that speeds up says its tempo ceiling, and only when technical numbers are wanted (`simple`
 * off), as the guitar map always did. A step skill has one tempo for good, so a ceiling would be a
 * number that never moves: it names the step practice starts from instead, in the words the step
 * itself is called by ("6 beats"). Those are the learner's words, so they show in plain mode too.
 *
 * `maxStep` is the highest step this singer's range has room for (`maxStepFor`). The stored step can be
 * above it: the easy notes were made smaller after a slide to the octave was reached. Practice then
 * starts from the highest step that fits, and that is the one named, or the line would promise an
 * exercise the plan will not hold. Left out, or not a number, the ladder goes to its end.
 */
export function skillPaceText(
  skill: Pick<SkillDef, 'steps'>,
  state: Pick<SkillState, 'tempoCeiling' | 'step'> | undefined,
  simple: boolean,
  maxStep?: number,
): string | null {
  if (!state) return null
  const steps = skill.steps ?? []
  if (steps.length > 0) {
    const last = steps.length - 1
    return `now: ${steps[stepWithin(state.step, stepWithin(maxStep, last, last), 0)].label}`
  }
  if (simple || !(state.tempoCeiling > 0)) return null
  return `ceiling ${Math.round(state.tempoCeiling)} bpm`
}

/*
 * One check in the list of checks on Progress. Whose check it is is read from the record's own stamp
 * (a row without one is a guitar check), not from the instrument on screen, so a line can never be
 * worded for the other side. The guitar's words are the ones the list always had.
 */

/** A check with every task of it gone well: its count is tinted. None of none is all of them, as the list always had it. */
export function checkAllWell(check: Pick<TestRecord, 'results'>): boolean {
  return check.results.every((r) => r.passed)
}

/**
 * The badge in front of a check. The guitar's is the kind of check as it is stored ("checkpoint",
 * "monthly", "placement"). Singing has one kind, and a singer knows it as the check: "checkpoint" is
 * the Coach's own word, and the report beside the badge begins "Check: …".
 */
export function checkBadge(check: Pick<TestRecord, 'type' | 'instrument'>): string {
  return instrumentOf(check) === 'voice' ? 'check' : check.type
}

/** How many of a check's tasks went well: "2/3 passed", and for a singer "2/3 done well", as the report says it. */
export function checkTally(check: Pick<TestRecord, 'results' | 'instrument'>): string {
  const passed = check.results.filter((r) => r.passed).length
  return `${passed}/${check.results.length} ${instrumentOf(check) === 'voice' ? 'done well' : 'passed'}`
}

/**
 * The day of the last check, as its tile shows it. The guitar's is the whole date, as it always stood
 * there. A singer's is the day and the month ("Dec 29"): in the tile's large type a date of ten
 * characters is wider than the tile on a 320 px phone, and ran over its border to the edge of the
 * screen. The list of checks under the tiles has the whole date.
 */
export function lastCheckDay(at: number, instrument: InstrumentId = 'guitar'): string {
  const day = new Date(at)
  return instrument === 'voice' ? day.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : day.toLocaleDateString()
}

/** What the page says around the list of checks: under its title, over the list, in an empty list, and on the tile of the last one. */
export interface CheckListWords {
  subtitle: string
  heading: string
  none: string
  last: string
}

const PLAIN_CHECK_LIST: CheckListWords = { subtitle: 'Your skills, practice time and skill checks.', heading: 'Skill checks', none: 'No skill checks yet.', last: 'Last skill check' }
const NUMBERED_CHECK_LIST: CheckListWords = { subtitle: 'Skills, practice time and test history.', heading: 'Tests', none: 'No tests taken yet.', last: 'Last test' }

/**
 * The words around the list of checks. The guitar's follow the feedback setting, as they always did:
 * "Skill checks" in plain feedback, "Tests" with the numbers on. Singing has a weekly check and no
 * tests, so a singer reads the plain words either way: switching the numbers on does not turn a check
 * into a test.
 */
export function checkListWords(instrument: InstrumentId, simple: boolean): CheckListWords {
  return simple || instrument === 'voice' ? PLAIN_CHECK_LIST : NUMBERED_CHECK_LIST
}

/** Consecutive local days with at least one attempt, ending today or yesterday. */
export function practiceStreakDays(attempts: Attempt[], now: number): number {
  const days = new Set(attempts.filter((a) => !a.bleed).map((a) => dayKey(new Date(a.at))))
  const today = new Date(now)
  let cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  if (!days.has(dayKey(cursor))) cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() - 1)
  let streak = 0
  while (days.has(dayKey(cursor))) {
    streak++
    cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() - 1)
  }
  return streak
}
