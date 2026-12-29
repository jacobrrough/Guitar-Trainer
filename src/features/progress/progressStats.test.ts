import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { VOICE_COURSE } from '../../lessons/voiceCourse'
import { CATEGORY_LABELS, SKILLS } from '../../training/skills'
import type { Attempt, LearnerModel, SkillCategory, SkillDef, SkillState, TestRecord } from '../../training/types'
import { VOICE_SKILLS } from '../../training/voiceSkills'
import { voiceMaxSteps } from '../../training/voicePlan'
import { CheckRow, Tile } from './ProgressPage'
import { RatingChart } from './RatingChart'
import { SkillDetails, SkillMap } from './SkillMap'
import { bandCounts, categoriesOf, categorySummary, checkAllWell, checkBadge, checkListWords, checkTally, lastCheckDay, practiceStreakDays, ratingSeries, skillPaceText, weeklyMinutes } from './progressStats'

function attempt(at: number, extra: Partial<Attempt> = {}): Attempt {
  return { at, kind: 'practice', durationSec: 60, ...extra } as Attempt
}

// Wednesday 2026-11-11 12:00 local
const NOW = new Date(2026, 10, 11, 12).getTime()
const day = (offset: number, hour = 10) => new Date(2026, 10, 11 + offset, hour).getTime()

describe('weeklyMinutes', () => {
  it('buckets by Monday-start local weeks', () => {
    const res = weeklyMinutes(
      [attempt(day(0), { durationSec: 120 }), attempt(day(-2), { durationSec: 60 }), attempt(day(-3), { durationSec: 600 })],
      NOW,
      3,
    )
    expect(res.map((r) => r.weekStart)).toEqual(['2026-10-26', '2026-11-02', '2026-11-09'])
    expect(res.map((r) => r.minutes)).toEqual([0, 10, 3])
  })
  it('ignores attempts outside the window', () => {
    expect(weeklyMinutes([attempt(day(-100))], NOW, 2).every((r) => r.minutes === 0)).toBe(true)
  })
})

describe('ratingSeries', () => {
  it('filters by skill, requires ratingAfter and sorts ascending', () => {
    const res = ratingSeries(
      [
        attempt(3, { skillId: 'a', ratingAfter: 30 }),
        attempt(1, { skillId: 'a', ratingAfter: 10 }),
        attempt(2, { skillId: 'b', ratingAfter: 99 }),
        attempt(4, { skillId: 'a' }),
      ],
      'a',
    )
    expect(res).toEqual([
      { at: 1, rating: 10 },
      { at: 3, rating: 30 },
    ])
  })
})

describe('practiceStreakDays', () => {
  it('counts consecutive days ending today', () => {
    expect(practiceStreakDays([attempt(day(0)), attempt(day(-1)), attempt(day(-2)), attempt(day(-4))], NOW)).toBe(3)
  })
  it('allows ending yesterday', () => {
    expect(practiceStreakDays([attempt(day(-1)), attempt(day(-2))], NOW)).toBe(2)
  })
  it('is zero after a gap', () => {
    expect(practiceStreakDays([attempt(day(-2))], NOW)).toBe(0)
    expect(practiceStreakDays([], NOW)).toBe(0)
  })
})

describe('categorySummary', () => {
  it('averages effective ratings with missing as 0', () => {
    const skills = [
      { id: 'a', category: 'fretting' },
      { id: 'b', category: 'fretting' },
      { id: 'c', category: 'ear' },
    ] as SkillDef[]
    const model = {
      skills: { a: { skillId: 'a', rating: 95, lastPracticedAt: NOW } },
      songItems: {},
      profile: {},
    } as unknown as LearnerModel
    const res = categorySummary(model, skills, NOW)
    expect(res.map((r) => r.category)).toEqual(['fretting', 'ear'])
    expect(res[0]).toMatchObject({ mean: 47.5, mastered: 1, total: 2 })
    expect(res[1]).toMatchObject({ mean: 0, mastered: 0, total: 1 })
  })
})

describe('runs that did not count', () => {
  const at = new Date(2026, 4, 13, 10).getTime()
  const base = { at, kind: 'practice', perfects: 4, goods: 0, misses: 0, total: 4, timingMedianMs: null, timingStdevMs: null, coverage: 1, durationSec: 600, playedTempo: 60, targetTempo: 60, speed: 1, difficulty: 10, performance: 1, accuracy: 1, reliable: true } as const

  it('a run in which the microphone heard the app itself adds no minutes and no streak day', () => {
    const now = at + 3600_000
    expect(weeklyMinutes([{ ...base }, { ...base, bleed: true, reliable: false }], now).at(-1)?.minutes).toBe(10)
    expect(practiceStreakDays([{ ...base, bleed: true, reliable: false }], now)).toBe(0)
    expect(practiceStreakDays([{ ...base }], now)).toBe(1)
  })
})

/** A stored skill state, practised a moment ago so no rust applies. */
function state(skillId: string, rating: number, extra: Partial<SkillState> = {}): SkillState {
  return { skillId, rating, confidence: 3, tempoCeiling: 0, ease: 2.3, intervalDays: 2, plateauStep: 0, attempts: 4, lastPracticedAt: NOW, ...extra }
}

/** One device, both instruments: what the skill-state table holds once somebody plays and sings. */
function mixedModel(): LearnerModel {
  return {
    skills: {
      [SKILLS[0].id]: state(SKILLS[0].id, 95, { tempoCeiling: 92.4 }),
      [SKILLS[1].id]: state(SKILLS[1].id, 78),
      [SKILLS[2].id]: state(SKILLS[2].id, 76),
      'voice.pitch.match': state('voice.pitch.match', 80, { step: 2 }),
      'voice.pitch.hold': state('voice.pitch.hold', 91, { step: 1 }),
      'voice.pitch.steps': state('voice.pitch.steps', 40, { tempoCeiling: 66 }),
    },
    songItems: {},
    profile: {},
  } as unknown as LearnerModel
}

const GUITAR_CATEGORIES: SkillCategory[] = ['fretting', 'picking', 'chords', 'lead', 'timing', 'ear']
const VOICE_CATEGORIES: SkillCategory[] = ['pitch', 'range', 'breath']

describe('the categories of an instrument', () => {
  it('guitar keeps the six it always had, in the order the skill map draws them', () => {
    expect(categoriesOf(SKILLS)).toEqual(GUITAR_CATEGORIES)
  })

  it('singing has its own three', () => {
    expect(categoriesOf(VOICE_SKILLS)).toEqual(VOICE_CATEGORIES)
  })

  it('no skill of either instrument is left without a card', () => {
    for (const skills of [SKILLS, VOICE_SKILLS]) {
      const shown = categoriesOf(skills)
      expect(skills.filter((s) => !shown.includes(s.category))).toEqual([])
    }
  })

  it('goes by what the list holds, not by the order it is written in, and names each category once', () => {
    expect(categoriesOf([...VOICE_SKILLS].reverse())).toEqual(VOICE_CATEGORIES)
    expect(categoriesOf([...SKILLS].reverse())).toEqual(GUITAR_CATEGORIES)
    expect(categoriesOf([{ category: 'breath' }, { category: 'ear' }, { category: 'breath' }])).toEqual(['ear', 'breath'])
    expect(categoriesOf([])).toEqual([])
  })
})

describe('categorySummary for two instruments', () => {
  it('left alone it still reports the six guitar categories and no other', () => {
    const res = categorySummary(mixedModel(), [...SKILLS, ...VOICE_SKILLS], NOW)
    expect(res.map((r) => r.category)).toEqual(GUITAR_CATEGORIES)
  })

  it('takes the order to report in', () => {
    const res = categorySummary(mixedModel(), VOICE_SKILLS, NOW, ['breath', 'pitch'])
    expect(res.map((r) => r.category)).toEqual(['breath', 'pitch'])
    expect(res.map((r) => r.label)).toEqual([CATEGORY_LABELS.breath, CATEGORY_LABELS.pitch])
  })

  it('a device that plays and sings shows only the instrument asked for', () => {
    const model = mixedModel()
    const voice = categorySummary(model, VOICE_SKILLS, NOW, categoriesOf(VOICE_SKILLS))
    expect(voice.map((r) => r.category)).toEqual(VOICE_CATEGORIES)
    // Counted over the singing skills alone: the guitar skill rated 95 is in no singing category.
    expect(voice.reduce((sum, r) => sum + r.total, 0)).toBe(VOICE_SKILLS.length)
    const breath = VOICE_SKILLS.filter((s) => s.category === 'breath')
    expect(voice.find((r) => r.category === 'breath')).toMatchObject({ mean: 91 / breath.length, mastered: 1, total: breath.length })
    expect(voice.reduce((sum, r) => sum + r.mastered, 0)).toBe(1)

    const guitar = categorySummary(model, SKILLS, NOW, categoriesOf(SKILLS))
    expect(guitar.reduce((sum, r) => sum + r.total, 0)).toBe(SKILLS.length)
    // The singing skill rated 91 is not a mastered guitar skill.
    expect(guitar.reduce((sum, r) => sum + r.mastered, 0)).toBe(1)
  })
})

describe('the skills tile', () => {
  it('counts the skills of the list it is given and nothing else in the model', () => {
    const model = mixedModel()
    expect(bandCounts(model, SKILLS, NOW)).toEqual({ mastered: 1, solid: 2, total: SKILLS.length })
    expect(bandCounts(model, VOICE_SKILLS, NOW)).toEqual({ mastered: 1, solid: 1, total: VOICE_SKILLS.length })
  })

  it('a skill never practised is neither', () => {
    expect(bandCounts({ skills: {}, songItems: {}, profile: {} } as unknown as LearnerModel, VOICE_SKILLS, NOW)).toEqual({ mastered: 0, solid: 0, total: VOICE_SKILLS.length })
  })
})

describe('the list of checks, in the words of the instrument', () => {
  const check = (passed: boolean[], over: Partial<Pick<TestRecord, 'type' | 'instrument'>> = {}): Pick<TestRecord, 'type' | 'results' | 'instrument'> => ({
    type: 'checkpoint',
    results: passed.map((p, i) => ({ taskId: `t${i}`, attempt: attempt(NOW), passed: p })),
    ...over,
  })

  it('a guitar check keeps its badge and its count, letter for letter', () => {
    expect(checkBadge(check([true, false]))).toBe('checkpoint')
    expect(checkBadge(check([true], { type: 'placement' }))).toBe('placement')
    expect(checkBadge(check([true], { type: 'monthly', instrument: 'guitar' }))).toBe('monthly')
    expect(checkTally(check([true, false, true]))).toBe('2/3 passed')
    expect(checkTally(check([], { instrument: 'guitar' }))).toBe('0/0 passed')
  })

  it('a sung check is a "check", and its tasks were "done well"', () => {
    const sung = check([true, false, true], { instrument: 'voice' })
    expect(checkBadge(sung)).toBe('check')
    expect(checkTally(sung)).toBe('2/3 done well')
    expect(checkTally(check([true], { instrument: 'voice' }))).toBe('1/1 done well')
    expect(checkTally(check([false, false], { instrument: 'voice' }))).toBe('0/2 done well')
    for (const text of [checkBadge(sung), checkTally(sung)]) expect(text).not.toMatch(/\b(checkpoint|tests?|passed|monthly|placement|fail\w*)\b/i)
  })

  it('reads whose check it is from the record itself, whatever is on screen', () => {
    // The stamp decides. A record without one is a guitar check, as every stored row without one is.
    expect(checkBadge({ type: 'checkpoint' })).toBe('checkpoint')
    expect(checkBadge({ type: 'checkpoint', instrument: undefined })).toBe('checkpoint')
    expect(checkTally({ results: [] })).toBe('0/0 passed')
    // Singing has the weekly check alone; should another kind ever be stamped for a voice it is still a "check".
    expect(checkBadge(check([true], { type: 'monthly', instrument: 'voice' }))).toBe('check')
  })

  it('says whether every task went well, for the tint of the count: never for a check with no task in it', () => {
    expect(checkAllWell(check([true, true]))).toBe(true)
    expect(checkAllWell(check([true, false]))).toBe(false)
    expect(checkAllWell(check([true], { instrument: 'voice' }))).toBe(true)
    // As the page always tinted it: none of none is all of them.
    expect(checkAllWell(check([]))).toBe(true)
  })

  it('the words around the list are the guitar\'s as they were, in plain feedback and with the numbers on', () => {
    expect(checkListWords('guitar', true)).toEqual({ subtitle: 'Your skills, practice time and skill checks.', heading: 'Skill checks', none: 'No skill checks yet.', last: 'Last skill check' })
    expect(checkListWords('guitar', false)).toEqual({ subtitle: 'Skills, practice time and test history.', heading: 'Tests', none: 'No tests taken yet.', last: 'Last test' })
  })

  it('a singer never reads "test" around the list, with plain feedback or without it', () => {
    // Singing has one weekly check and no tests. A singer who switched the numbers on still sings checks.
    const plain = checkListWords('voice', true)
    expect(plain).toEqual(checkListWords('guitar', true))
    expect(checkListWords('voice', false)).toEqual(plain)
    for (const said of Object.values(checkListWords('voice', false))) expect(said).not.toMatch(/\btests?\b|checkpoint|passed|guitar|\bplay/i)
  })
})

/**
 * At 320 px a tile of the top row has 104 px for its words. A singer's page keeps every word inside
 * its tile and in view; the guitar's page is drawn as it always was (the sizes are measured in a
 * browser, here the markup is held to what gives them).
 */
describe('the tiles and the list of checks on the narrowest phone', () => {
  const at = new Date(2026, 11, 29, 9).getTime()
  const classOf = (html: string, text: string) => new RegExp(`class="([^"]*)">${text}<`).exec(html)?.[1].split(' ') ?? []
  const record = (over: Partial<TestRecord> = {}): TestRecord => ({
    id: 1,
    at,
    type: 'checkpoint',
    tasks: [],
    results: [{ taskId: 't0', attempt: attempt(at), passed: true }],
    report: { headline: 'Checkpoint: 1 of 1 passed', lines: [], ratingDeltas: {}, nextFocus: [] },
    ...over,
  })

  it('a singer reads the day of the last check without the year: ten characters ran past the tile\'s border', () => {
    const day = lastCheckDay(at, 'voice')
    expect(day).toBe(new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))
    expect(day).not.toContain('2026')
    expect(day.length).toBeLessThan(new Date(at).toLocaleDateString().length)
  })

  it('a guitarist reads the date as it always stood there', () => {
    expect(lastCheckDay(at, 'guitar')).toBe(new Date(at).toLocaleDateString())
    expect(lastCheckDay(at)).toBe(new Date(at).toLocaleDateString())
  })

  it('the small line of a tile is cut short as before, and wraps where it is told to', () => {
    const tile = (wrap?: boolean) => renderToStaticMarkup(createElement(Tile, { label: 'Skills', value: '0 / 0 / 12', sub: 'mastered / strong / total', wrap }))
    // The guitar's tile: its three lines, class for class.
    expect(tile()).toContain(
      '<div class="text-xs uppercase tracking-wide text-muted">Skills</div><div class="mt-1 text-2xl font-bold tabular-nums">0 / 0 / 12</div><div class="mt-1 truncate text-xs text-muted">mastered / strong / total</div>',
    )
    expect(tile(false)).toBe(tile())
    // A singer's: the same words, all of them.
    expect(textOf(tile(true))).toEqual(textOf(tile()))
    expect(classOf(tile(true), 'mastered / strong / total')).not.toContain('truncate')
    expect(classOf(tile(true), 'mastered / strong / total')).toEqual(expect.arrayContaining(['mt-1', 'text-xs', 'text-muted']))
  })

  it('the line of a sung check keeps its headline whole on a phone: on a line of its own, not squeezed to nothing between the date and the count', () => {
    const sung = renderToStaticMarkup(createElement(CheckRow, { check: record({ instrument: 'voice', report: { headline: 'Check: 1 of 1 done well', lines: [], ratingDeltas: {}, nextFocus: [] } }) }))
    expect(textOf(sung)).toEqual(['check', new Date(at).toLocaleDateString(), 'Check: 1 of 1 done well', '1/1 done well'])
    const headline = classOf(sung, 'Check: 1 of 1 done well')
    // Under the `sm` step it takes the whole width and goes last, so badge, date and count share the line above it.
    expect(headline).toEqual(expect.arrayContaining(['order-last', 'basis-full']))
    expect(headline).not.toContain('truncate')
    expect(headline).not.toContain('flex-1')
    // From there up it is the line it always was.
    expect(headline).toEqual(expect.arrayContaining(['sm:order-none', 'sm:min-w-0', 'sm:flex-1', 'sm:truncate']))
  })

  it('the line of a guitar check is drawn as it always was', () => {
    const played = renderToStaticMarkup(createElement(CheckRow, { check: record() }))
    expect(textOf(played)).toEqual(['checkpoint', new Date(at).toLocaleDateString(), 'Checkpoint: 1 of 1 passed', '1/1 passed'])
    expect(played).toContain('<li class="flex flex-wrap items-center gap-2 py-2 text-sm">')
    expect(played).toContain('<span class="min-w-0 flex-1 truncate">Checkpoint: 1 of 1 passed</span>')
    // Whose line it is is read from the record: a row without a stamp is a guitar check.
    expect(renderToStaticMarkup(createElement(CheckRow, { check: record({ instrument: 'guitar' }) }))).toBe(played)
  })
})

describe('how far a skill has come, in the line under its bar', () => {
  const hold = VOICE_SKILLS.find((s) => s.id === 'voice.pitch.hold') as SkillDef
  const steps = VOICE_SKILLS.find((s) => s.id === 'voice.pitch.steps') as SkillDef

  it('a guitar skill says its ceiling as it always did, and only with the technical numbers on', () => {
    expect(skillPaceText(SKILLS[0], { tempoCeiling: 92.4 }, false)).toBe('ceiling 92 bpm')
    expect(skillPaceText(SKILLS[0], { tempoCeiling: 92.4 }, true)).toBeNull()
    expect(skillPaceText(SKILLS[0], { tempoCeiling: 0 }, false)).toBeNull()
    expect(skillPaceText(SKILLS[0], undefined, false)).toBeNull()
  })

  it('a step skill names its step in the learner\'s words, never a tempo', () => {
    expect(hold.steps?.map((s) => s.label)).toContain('6 beats')
    for (const simple of [true, false]) {
      const text = skillPaceText(hold, { tempoCeiling: 60, step: 1 }, simple)
      expect(text).toBe('now: 6 beats')
      expect(text).not.toMatch(/bpm|ceiling/)
    }
    // No step stored yet: the first one.
    expect(skillPaceText(hold, { tempoCeiling: 0 }, true)).toBe(`now: ${hold.steps?.[0].label}`)
  })

  it('a stored step past the end of the ladder reads as the last step', () => {
    const last = hold.steps?.at(-1)?.label
    expect(skillPaceText(hold, { tempoCeiling: 0, step: 99 }, true)).toBe(`now: ${last}`)
    expect(skillPaceText(hold, { tempoCeiling: 0, step: -3 }, true)).toBe(`now: ${hold.steps?.[0].label}`)
  })

  it('a step skill never practised says nothing', () => {
    expect(skillPaceText(hold, undefined, true)).toBeNull()
  })

  it('never names a step the singer\'s range cannot hold: practice starts from the highest one that fits', () => {
    const slides = VOICE_SKILLS.find((s) => s.id === 'voice.range.slides') as SkillDef
    const labels = slides.steps?.map((s) => s.label) ?? []
    // Reached the slide to the octave, then the easy notes were made smaller. The smallest range the app
    // stores (eight notes) holds the slide to note 5 and not the one to note 8, and so does one a note short of an octave.
    const reached = { tempoCeiling: 0, step: 2 }
    expect(skillPaceText(slides, reached, true)).toBe(`now: ${labels[2]}`)
    expect(skillPaceText(slides, reached, true, voiceMaxSteps({ low: 48, high: 55 })[slides.id])).toBe(`now: ${labels[1]}`)
    expect(skillPaceText(slides, reached, true, voiceMaxSteps({ low: 48, high: 59 })[slides.id])).toBe(`now: ${labels[1]}`)
    // A range with room for all of it changes nothing, and neither does a limit above what was reached.
    expect(skillPaceText(slides, reached, true, voiceMaxSteps({ low: 48, high: 60 })[slides.id])).toBe(`now: ${labels[2]}`)
    expect(skillPaceText(slides, { tempoCeiling: 0, step: 0 }, true, 2)).toBe(`now: ${labels[0]}`)
    // A limit that is no step of the ladder is no limit, and a tempo skill has no steps to limit.
    expect(skillPaceText(slides, reached, true, Number.NaN)).toBe(`now: ${labels[2]}`)
    expect(skillPaceText(slides, reached, true, -1)).toBe(`now: ${labels[0]}`)
    expect(skillPaceText(steps, { tempoCeiling: 66 }, false, 0)).toBe('ceiling 66 bpm')
  })

  it('a singing skill that speeds up is treated as a guitar skill is', () => {
    expect(skillPaceText(steps, { tempoCeiling: 66 }, false)).toBe('ceiling 66 bpm')
    expect(skillPaceText(steps, { tempoCeiling: 66 }, true)).toBeNull()
  })
})

describe('the skill map', () => {
  const noop = () => {}
  const draw = (props: Partial<Parameters<typeof SkillMap>[0]> = {}) =>
    renderToStaticMarkup(createElement(SkillMap, { model: mixedModel(), now: NOW, onPin: noop, seriesFor: () => [], taughtSkillIds: [], ...props }))
  // The whole label, closing quote included: "Slides" (singing) begins "Slides into and out of notes" (guitar).
  const row = (skill: SkillDef) => `aria-label="Expand ${skill.name}"`
  const headings = (html: string) => [...html.matchAll(/<h3[^>]*>([^<]*)<\/h3>/g)].map((m) => m[1])

  it('left alone it draws the guitar: its six cards and every guitar skill, no singing skill', () => {
    const html = draw()
    expect(headings(html)).toEqual(GUITAR_CATEGORIES.map((c) => CATEGORY_LABELS[c]))
    for (const skill of SKILLS) expect(html.includes(row(skill))).toBe(true)
    for (const skill of VOICE_SKILLS) expect(html.includes(row(skill))).toBe(false)
  })

  it('given the singing skills it draws their three cards and no guitar skill', () => {
    const html = draw({ skills: VOICE_SKILLS, course: VOICE_COURSE })
    expect(headings(html)).toEqual(VOICE_CATEGORIES.map((c) => CATEGORY_LABELS[c]))
    for (const skill of VOICE_SKILLS) expect(html.includes(row(skill))).toBe(true)
    for (const skill of SKILLS) expect(html.includes(row(skill))).toBe(false)
  })

  it('a step skill shows its step where a tempo skill shows nothing in plain mode, and never a ceiling', () => {
    const html = draw({ skills: VOICE_SKILLS, course: VOICE_COURSE })
    expect(html.includes('now: all your easy notes')).toBe(true)
    expect(html.includes('now: 6 beats')).toBe(true)
    expect(/ceiling|bpm/.test(html)).toBe(false)
  })

  it('what is locked is worked out inside the instrument: a strong guitar skill opens no singing skill', () => {
    const html = draw({ skills: VOICE_SKILLS, course: VOICE_COURSE, model: { ...mixedModel(), skills: { [SKILLS[0].id]: state(SKILLS[0].id, 95) } } })
    // "Hold a note steady" builds on "Match a note", which this singer has not sung yet.
    expect(html.includes('first get better at: Match a note')).toBe(true)
  })

  it('a skill the singer has begun, one tier above what they can already do, is open, as on the guitar map', () => {
    // "Step up and down" (tier 1) is under way, so "Small jumps" (tier 2), once begun, is not held back
    // by the skills under it. Reckoned among the guitar's skills there would be nothing under way at all.
    const singer = { ...mixedModel(), skills: { 'voice.pitch.steps': state('voice.pitch.steps', 30), 'voice.interval.thirds': state('voice.interval.thirds', 10) } }
    const html = draw({ skills: VOICE_SKILLS, course: VOICE_COURSE, model: singer })
    expect(html.includes('<span class="text-sm font-medium">Small jumps</span>')).toBe(true)
    // One that was never begun stays locked.
    expect(html.includes('<span class="text-sm font-medium text-muted">Bigger jumps</span>')).toBe(true)
  })

  it('prints the score beside each bar, as the guitar map always did', () => {
    const html = draw()
    expect(html.includes('tabular-nums text-slate-300">95</span>')).toBe(true)
    expect(html.includes('tabular-nums text-slate-300">78</span>')).toBe(true)
  })

  it('can leave the score out: the bar and its word stay, the number is still there for a screen reader', () => {
    const html = draw({ skills: VOICE_SKILLS, course: VOICE_COURSE, scores: false })
    expect(/tabular-nums text-slate-300">\d+<\/span>/.test(html)).toBe(false)
    expect(html.includes('aria-valuenow="80"')).toBe(true)
    expect(html.includes('>Strong</span>')).toBe(true)
    // With the scores asked for, the singing map prints them too.
    expect(draw({ skills: VOICE_SKILLS, course: VOICE_COURSE }).includes('tabular-nums text-slate-300">80</span>')).toBe(true)
  })

  it('the step it shows is held to what the singer\'s range has room for', () => {
    const singer = { ...mixedModel(), skills: { 'voice.range.slides': state('voice.range.slides', 60, { step: 2 }), 'voice.pitch.match': state('voice.pitch.match', 80, { step: 2 }) } }
    const wide = draw({ skills: VOICE_SKILLS, course: VOICE_COURSE, model: singer })
    expect(wide.includes('now: up to note 8')).toBe(true)
    const narrow = draw({ skills: VOICE_SKILLS, course: VOICE_COURSE, model: singer, maxSteps: voiceMaxSteps({ low: 48, high: 55 }) })
    expect(narrow.includes('now: up to note 8')).toBe(false)
    expect(narrow.includes('now: up to note 5')).toBe(true)
    // A ladder that needs no room is not cut short by a small range.
    expect(narrow.includes('now: all your easy notes')).toBe(true)
  })

  describe('what opens under a skill', () => {
    const hold = VOICE_SKILLS.find((s) => s.id === 'voice.pitch.hold') as SkillDef
    const series = [
      { at: NOW - 3 * 86_400_000, rating: 41 },
      { at: NOW - 86_400_000, rating: 63 },
    ]
    const details = (props: Partial<Parameters<typeof SkillDetails>[0]> = {}) => renderToStaticMarkup(createElement(SkillDetails, { skill: hold, series, ...props }))

    it('is the description, the tips and the chart of the rating over time, as the guitar map always had', () => {
      const html = details({ skill: SKILLS[0] })
      expect(html.includes(SKILLS[0].description)).toBe(true)
      expect(SKILLS[0].tips.length).toBeGreaterThan(0)
      expect(html.split('<li>').length - 1).toBe(SKILLS[0].tips.length)
      expect(html.includes('<svg')).toBe(true)
      expect(html.includes('Rating over time, from 41 to 63')).toBe(true)
    })

    it('without the scores the chart is the plain one: the same line, with no rating on it or in its label', () => {
      // The grid of the other chart is labelled in ratings, numbers the singing side keeps off the screen.
      const html = details({ scores: false })
      expect(html.includes('<svg')).toBe(true)
      expect(/rating/i.test(html)).toBe(false)
      expect(/<text[^>]*>\s*\d/.test(html)).toBe(false)
      expect(html.includes('<polyline')).toBe(true)
      // The words stay.
      expect(html.includes(hold.description)).toBe(true)
      expect(html.includes('<li>')).toBe(hold.tips.length > 0)
    })

    it('without the scores a skill with too little history draws nothing and says nothing about data either', () => {
      expect(details({ scores: false, series: [] }).includes('Not enough data')).toBe(false)
      expect(details({ scores: false, series: [] }).includes('<svg')).toBe(false)
      expect(details({ series: [] }).includes('Not enough data yet')).toBe(true)
    })
  })

  it('a skill a finished singing lesson taught is open, though what it builds on is not solid yet', () => {
    const fresh = { ...mixedModel(), skills: {} }
    const locked = draw({ skills: VOICE_SKILLS, course: VOICE_COURSE, model: fresh })
    expect(locked.includes('<span class="text-sm font-medium text-muted">Step up and down</span>')).toBe(true)
    const taught = draw({ skills: VOICE_SKILLS, course: VOICE_COURSE, model: fresh, taughtSkillIds: ['voice.pitch.steps'] })
    expect(taught.includes('<span class="text-sm font-medium">Step up and down</span>')).toBe(true)
  })
})

/** What a learner reads of a drawn component: its text, one piece per element. */
function textOf(html: string): string[] {
  return html
    .split(/<[^>]*>/)
    .map((piece) => piece.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').trim())
    .filter((piece) => piece !== '')
}

const noop = () => {}
const HOLD = VOICE_SKILLS.find((s) => s.id === 'voice.pitch.hold') as SkillDef
/** Nothing a singer reads may be about a guitar, or put in the words the singing side never uses. */
const NOT_FOR_A_SINGER = /guitar|strum|fret|\bplay|\bwrong|failed|tone deaf|louder|\bpush|\bbelt/i
/** Numbers a beginner cannot use. */
const NO_USE_TO_A_BEGINNER = /\bms\b|\bcents?\b|\brating/i

/**
 * The line under a skill on the Progress page (RatingChart.tsx, and SkillDetails and the map in
 * SkillMap.tsx): the chart that has no numbers, drawn for a singer and read back.
 */
describe('the line under a skill on Progress, where the numbers are left out', () => {
  const DAY = 86_400_000
  const NOW = new Date(2026, 10, 11, 12).getTime()
  const series = [
    { at: NOW - 3 * DAY, rating: 41 },
    { at: NOW - 2 * DAY, rating: 52.4 },
    { at: NOW - DAY, rating: 63 },
  ]
  const chart = (props: Partial<Parameters<typeof RatingChart>[0]> = {}) => renderToStaticMarkup(createElement(RatingChart, { series, ...props }))
  const details = (props: Partial<Parameters<typeof SkillDetails>[0]> = {}) => renderToStaticMarkup(createElement(SkillDetails, { skill: { description: 'Hold one note.', tips: [] }, series, ...props }))
  /** The chart alone, without the words above it: the one drawing that is a picture with a label (the icons of the map are not). */
  const svgOf = (html: string) => /<svg[^>]*role="img"[\s\S]*?<\/svg>/.exec(html)?.[0] ?? ''
  /** What can be read off a drawing: its text, and its label for a screen reader. Not the numbers its shapes are placed by. */
  const readable = (html: string) => [...textOf(svgOf(html)), ...[...svgOf(html).matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1])]
  const line = (html: string) => /<polyline points="([^"]*)"/.exec(html)?.[1]
  const label = (html: string) => /aria-label="([^"]*)"/.exec(svgOf(html))?.[1]

  it('is the same line, with no number on it and none in what a screen reader is told', () => {
    const plain = chart({ plain: true })
    expect(line(plain)).toBeTruthy()
    expect(line(plain)).toBe(line(chart()))
    const read = readable(plain)
    // It still says what it is: a drawing without a label is nothing to a screen reader.
    expect(label(plain)).toBeTruthy()
    for (const piece of read) {
      expect(piece).not.toMatch(/\d/)
      expect(piece).not.toMatch(NO_USE_TO_A_BEGINNER)
      expect(piece).not.toMatch(/score|%|\bdata\b/i)
      expect(piece).not.toMatch(NOT_FOR_A_SINGER)
    }
    // The numbered chart is told apart by exactly these: the three marks of its grid and the two ends of the line.
    expect(readable(chart()).filter((piece) => /\d/.test(piece)).length).toBeGreaterThanOrEqual(4)
  })

  it('says in words which way the skill has gone, kindly either way', () => {
    const from = (first: number, last: number) => label(chart({ plain: true, series: [{ at: 1, rating: first }, { at: 2, rating: last }] })) ?? ''
    expect(from(41, 63)).toMatch(/stronger/)
    expect(from(63, 41)).not.toMatch(/stronger/)
    expect(from(63, 41)).toMatch(/a little more practice/)
    expect(from(50, 50)).toMatch(/about where it was/)
    // Less than a whole point either way is no move worth a word.
    expect(from(50, 50.3)).toBe(from(50, 50))
    for (const said of [from(41, 63), from(63, 41), from(50, 50)]) {
      expect(said).not.toMatch(/\d|worse|dropped|lost|bad\b|fell/i)
      expect(said).toMatch(/\.$/)
    }
  })

  it('a move is a whole point between the two ends of the line, not two numbers that happen to round apart', () => {
    const from = (first: number, last: number) => label(chart({ plain: true, series: [{ at: 1, rating: first }, { at: 2, rating: last }] })) ?? ''
    const still = from(50, 50)
    // A fifth of a point apart, on either side of a half: rounded one by one they read 50 and 51.
    expect(from(50.4, 50.6)).toBe(still)
    expect(from(50.6, 50.4)).toBe(still)
    // Nine tenths of a point is no move either; a whole one is, up or down.
    expect(from(50.5, 51.4)).toBe(still)
    expect(from(50.5, 51.5)).toMatch(/stronger/)
    expect(from(51.5, 50.5)).toMatch(/a little more practice/)
    // What lies between the two ends does not change which way it went.
    const dipped = label(chart({ plain: true, series: [{ at: 1, rating: 40 }, { at: 2, rating: 20 }, { at: 3, rating: 46 }] }))
    expect(dipped).toBe(from(40, 46))
  })

  it('draws ratings that are off the scale without a number, as any other: the line stops at the edge', () => {
    const wild = chart({ plain: true, series: [{ at: 1, rating: -20 }, { at: 2, rating: 250 }] })
    expect(line(wild)).toBe(line(chart({ plain: true, series: [{ at: 1, rating: 0 }, { at: 2, rating: 100 }] })))
    for (const piece of readable(wild)) expect(piece).not.toMatch(/\d/)
    // Two runs in the same moment: one place on the line, and still nothing to read a number from.
    const atOnce = chart({ plain: true, series: [{ at: 5, rating: 30 }, { at: 5, rating: 31 }] })
    expect(line(atOnce)).toBeTruthy()
    expect(line(atOnce)).not.toMatch(/NaN|Infinity/)
    for (const piece of readable(atOnce)) expect(piece).not.toMatch(/\d/)
  })

  it('says nothing at all where there is too little to draw a line from', () => {
    expect(chart({ plain: true, series: [] })).toBe('')
    expect(chart({ plain: true, series: series.slice(0, 1) })).toBe('')
  })

  it('leaves the chart with its numbers exactly as it was, asked for nothing or told it is not plain', () => {
    const html = chart()
    expect(html).toContain('aria-label="Rating over time, from 41 to 63"')
    expect(textOf(html).slice(0, 3)).toEqual(['50', '75', '90'])
    expect(textOf(html)).toHaveLength(5)
    expect(chart({ plain: false })).toBe(html)
    expect(chart({ series: [] })).toBe('<p class="text-xs text-muted">Not enough data yet</p>')
  })

  it('under a skill it is drawn wherever the scores are left out, and never a number with it', () => {
    // Nothing has to be asked for: leaving the scores out is what draws the line without its numbers.
    const plain = details({ scores: false })
    expect(svgOf(plain)).toBe(chart({ plain: true }))
    expect(plain).toContain('Hold one note.')
    // Where the scores are shown the chart is the one with its numbers, said or left to the default.
    expect(svgOf(details())).toBe(chart())
    expect(details({ scores: true })).toBe(details())
    // There is no third way to draw what opens under a skill: the words alone are for a skill with too little to draw.
    expect(svgOf(details({ scores: false, series: series.slice(0, 1) }))).toBe('')
  })

  it('the map draws it for every skill it draws without a score', () => {
    const hold = HOLD
    const model: LearnerModel = { skills: { [hold.id]: { skillId: hold.id, rating: 63, confidence: 3, tempoCeiling: 0, ease: 2.3, intervalDays: 0, plateauStep: 0, attempts: 4, step: 1 } }, songItems: {}, profile: { id: 2, goals: [], dailyMinutes: 20, startedAt: 0, streak: 0, longestStreak: 0, sessionsSinceTest: 0 } }
    const map = (props: Partial<Parameters<typeof SkillMap>[0]> = {}) =>
      renderToStaticMarkup(createElement(SkillMap, { model, now: NOW, onPin: noop, seriesFor: (id: string) => (id === hold.id ? series : []), taughtSkillIds: [], skills: VOICE_SKILLS, course: [], openSkillId: hold.id, ...props }))
    // A singer in plain mode: the line, and nothing to read a number from.
    const plain = map({ scores: false })
    expect(svgOf(plain)).toBe(chart({ plain: true }))
    expect(plain).toContain(hold.description)
    // With the scores on the map (the guitar, and a singer who asked for the numbers) it is the chart as it always was.
    expect(svgOf(map())).toBe(chart())
    // No skill is open unless one is named, as before.
    expect(svgOf(map({ scores: false, openSkillId: undefined }))).toBe('')
    expect(map({ scores: false, openSkillId: undefined })).not.toContain(hold.description)
  })
})
