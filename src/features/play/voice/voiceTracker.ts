import type { PitchFrame } from '../../../audio/AudioEngine'
import type { NoteGroup } from '../../../chart/events'
import { findBeatIndex } from '../../../chart/timing'
import { chartBpm, type Chart, type ChartNote, type VoiceCue, type VoiceJudge } from '../../../chart/types'
import { freqToMidi } from '../../../music/pitch'
import { MIN_HITS_FOR_TIMING } from '../../../training/constants'
import type { AttemptResult } from '../../../training/types'
import { BLEED_STEADY_MAX_LAG_SEC, BLEED_STEADY_SPREAD_SEC, detectSteadyBleed } from '../bleed'
import type { RunTracker } from '../runTracker'
import type { FrameOutcome, FrameSettings } from '../scoreFrame'
import type { GroupStatus, Judgement, ScoreSummary } from '../scoring'
import { VOICE, frameSeconds, noteWindows, perfectCents, settleWait, voiceScore, windowCentre, type NoteWindows } from './judge'
import { LevelJump, RoomFloor, ShownVoice, VoiceEar, centsFrom, heldFrom, isVoiced, octavesFrom, steadyMean, type Heard } from './voiceEar'

/**
 * Why a note came out as it did, for the tip on the result card (never for the score):
 * - `silent`: hardly a voice was heard during it;
 * - `low`, `high`: it was sung, under or over the note;
 * - `unsteady`: around the note, but not on it for long enough;
 * - `slid`: a note that counted, begun well under its pitch.
 */
export type NoteReason = 'silent' | 'low' | 'high' | 'unsteady' | 'slid'

/** One note of a sung run as the screen can show it. */
export interface NoteProgress {
  status: GroupStatus
  judgement?: Judgement
  /** Share (0..1) of the note's judged length sung in tune so far: how far its bar is filled. */
  share: number
  /** Once the note is settled: median distance from it in cents, any octave counting as the note (negative = under); null when nothing was heard. */
  cents: number | null
  /** Whole octaves from the written note to where it was sung (-1 = an octave lower); 0 until something counted. */
  octave: number
  reason?: NoteReason
}

/** What a whole run says about the singing; it travels with the summary (see `voiceFeedbackOf`). */
export interface VoiceFeedback {
  /** Notes settled so far, and how many of them counted. */
  notes: number
  hits: number
  /** How many notes carry each reason. */
  reasons: Record<NoteReason, number>
  /** The octave the notes that counted were mostly sung in, against the written one: -1 = an octave lower. */
  octave: number
  /** Median distance from the notes in cents (negative = under); null when nothing was heard. */
  medianCents: number | null
}

/** A sung run's summary carries the feedback along, so it reaches the result card the way the summary does. */
export type VoiceScoreSummary = ScoreSummary & { voice: VoiceFeedback }

/** The feedback of a sung run, from the summary the player hands on; undefined for a guitar run. */
export function voiceFeedbackOf(summary: ScoreSummary): VoiceFeedback | undefined {
  return (summary as Partial<VoiceScoreSummary>).voice
}

/**
 * A scored note as the tracker hands it out. It has the shape of the guitar tracker's `GroupState` (a
 * group of one note), so whatever draws or counts note states takes either.
 */
export interface VoiceNoteState {
  group: NoteGroup
  status: GroupStatus
  judgement?: Judgement
}

interface Tracked extends VoiceNoteState {
  note: ChartNote
  /** Place among the tracker's notes (for the per-note facts worked out once). */
  index: number
  /** The written span in song time. A note left open from the pass before lies one loop length earlier. */
  start: number
  end: number
  w: NoteWindows
  /** Song time from which nothing more can count for the note. */
  settleAt: number
  inRange: boolean
  /** Seconds in tune, of which `outside` came from before the note's start or after its end. */
  inTune: number
  outside: number
  /** Seconds outside the band that count if the note as a whole turns out to be on pitch: the far ends of a vibrato. */
  swing: number
  /** Seconds a voice was heard during the note, on any pitch. */
  voiced: number
  /** Distance from the note, in cents, of each frame that is the note's own. */
  errors: number[]
  /** Sum of the octaves the credited frames were sung in, and how many frames that is. */
  octaves: number
  credited: number
  /** Song time of the first frame that counted, and of the last one in the note's own time: how far it has been held. */
  first?: number
  heldTo?: number
  /** The longest the note went without a frame that counted, between two frames of its own time (song time): a breath in the middle of it, or a stretch off the note. */
  hole: number
  /** Seconds near the start that were more than a semitone under the note. */
  under: number
  /** The note's own frames of the last moments, for the steady mean. */
  recent: Array<{ time: number; cents: number; seconds: number }>
  cents: number | null
  reason?: NoteReason
}

/** The last note of a turn that counted: what an octave written after it is measured from (see `offOctave`). */
interface Anchor {
  turn: number
  midi: number
  /** Whole octaves from where it is written to where it was sung. */
  octave: number
}

interface CueState {
  /** Someone was on the cue's pitch before it began. */
  before: boolean
  first?: number
  seconds: number
}

function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

const noReasons = (): Record<NoteReason, number> => ({ silent: 0, low: 0, high: 0, unsteady: 0, slid: 0 })

/**
 * Scores singing against the notes of a sung chart (`chart.voice`).
 *
 * A guitar note is an event: it is struck or it is not. A sung note is a stretch of time, so what is
 * measured is how much of each note was sung inside a band of cents around it, in any octave. Every
 * frame of the pitch detector is a few milliseconds of singing and is credited to one note at most:
 * the note being sung, else the note before it (the singer is late) or the note after it (early), and
 * what comes from outside a note's own span is capped below anything that makes a hit. That is what
 * keeps one held pitch from paying for two notes, and a flat singer from being credited through the
 * neighbouring notes. Two notes an octave apart are one pitch to a rule that takes any octave, so the
 * second of them is held to the octave of the first (`offOctave`).
 *
 * The app's own cues (the starting note, the guide's turn of an echo) are in the chart; whatever is
 * heard while one sounds is dropped, because on a bare phone that is the speaker.
 */
export class VoiceTracker implements RunTracker {
  /** Singing is scored from the single pitch alone. */
  readonly needsSpectrum = false
  private readonly notes: ChartNote[]
  private readonly judge: VoiceJudge
  private readonly cues: VoiceCue[]
  private readonly perfectWithin: number
  /** Per note: its bar, whether it lasts a beat or more, whether it lies at the top of the piece, which turn it is sung in. */
  private readonly bars: number[] = []
  private readonly long: boolean[]
  private readonly top: boolean[]
  private readonly turn: number[]
  private readonly hasBeats: boolean
  /** Seconds of song time from one beat to the next: the count-in clicks are this far apart. */
  private readonly beat: number
  /** The microphone's sample rate, asked for when the first frame arrives (see the constructor). */
  private sampleRate: number | (() => number)
  /**
   * Real seconds from the pitch a frame reports to its stamp, between two frames, and from the last
   * moment a frame can count for a note to the note's verdict. All three follow the sample rate.
   */
  private centre = 0
  private hop = 0
  private wait = 0
  private readonly ear: VoiceEar
  /** What of the pitch heard is drawn as the singer's voice (the dot). It listens in a run and outside one. */
  private readonly voice = new ShownVoice()
  private readonly jump = new LevelJump()
  private readonly floor: RoomFloor
  private speed = 1
  /** The notes of the pass being sung, in order of time. */
  private pass: Tracked[] = []
  private byId = new Map<number, Tracked>()
  /** Notes of the pass before whose sound may still be on its way (see `nextPass`). */
  private tail: Tracked[] = []
  /** Everything a frame can count for, in order of time: the open notes of the pass before, then this pass. */
  private open: Tracked[] = []
  private cursor = 0
  private range: { from: number; to: number } | null = null
  /** Frames before this song time are the count-in: they tell what the room sounds like ... */
  private origin = 0
  /**
   * ... until the song has begun. From then on a frame that lands before the start again (after a loop
   * wrap, the frames of the old pass's end do) is singing, not the room.
   */
  private begun = false
  private lastSongTime: number | null = null
  private lastHeard: Heard | null = null
  private shown: number[] = []
  private announce: Judgement | null = null
  /** Notes a frame settled as missed, not yet handed out by `advance`. */
  private unreported: VoiceNoteState[] = []
  private cueHeard: CueState[] = []
  /** Cues that follow another one closely: what sounds before them is the cue before. */
  private cueJoined: boolean[] = []
  /** Song time of the first frame of the count-in, and of every frame in it that was an attack (see `clicksHeard`). */
  private countInFrom: number | null = null
  private countInAttacks: number[] = []
  /** The last note that counted, in this pass and among the notes left open from the pass before. */
  private anchor: Anchor | null = null
  private tailAnchor: Anchor | null = null
  private passes = 0
  private perfects = 0
  private goods = 0
  private misses = 0
  private streak = 0
  private maxStreak = 0
  private starts: number[] = []
  private barHits: number[] = []
  private barResolved: number[] = []
  private resolved = 0
  private heardNotes = 0
  /** For "the key sits too high": the top notes settled and those of them sung under the note, the notes under the top and those of them missed (see `settle`). */
  private topTotal = 0
  private topMissed = 0
  private restTotal = 0
  private restMissed = 0
  private noteCents: number[] = []
  private reasons = noReasons()
  private octaveSum = 0

  /**
   * `sampleRate` is the microphone's (the audio context's): the frames are timed with it. It may be
   * given as a function, which is called when the first frame arrives: the player builds its tracker
   * before there is an audio context to ask.
   */
  constructor(chart: Chart, notes: ChartNote[], opts: { sampleRate: number | (() => number) }) {
    const voice = chart.voice
    if (!voice) throw new Error('VoiceTracker: the chart is not a sung one')
    this.judge = voice.judge
    this.cues = [...voice.cues].sort((a, b) => a.time - b.time)
    this.perfectWithin = perfectCents(voice.judge)
    this.notes = [...notes].sort((a, b) => a.time - b.time || a.id - b.id)
    const beat = 60 / chartBpm(chart)
    this.beat = beat
    const highest = this.notes.reduce((m, n) => Math.max(m, n.midi), Number.NEGATIVE_INFINITY)
    this.long = this.notes.map((n) => n.duration >= beat - 1e-6)
    this.top = this.notes.map((n) => n.midi > highest - VOICE.topSemitones)
    // A turn is what is sung in one go: it ends where a new line begins (a breath) or where the app sings in between.
    const breaks = [...voice.lineStarts, ...this.cues.map((c) => c.time)]
    let turn = 0
    this.turn = this.notes.map((n, i) => {
      const before = this.notes[i - 1]
      if (before && breaks.some((t) => t > before.time + 1e-6 && t <= n.time + 1e-6)) turn++
      return turn
    })
    this.hasBeats = chart.beats.length > 0
    if (this.hasBeats) {
      for (const n of this.notes) {
        // A note written on a beat can come out a hair before the grid's own time for that beat.
        const i = findBeatIndex(chart.beats, n.time + 1e-6)
        this.bars.push(i < 0 ? 0 : chart.beats[i].bar)
      }
    }
    this.sampleRate = opts.sampleRate
    // Until the rate is known, the usual one. No frame has been timed with it by then.
    const rate = typeof opts.sampleRate === 'number' ? opts.sampleRate : 48000
    this.ear = new VoiceEar(rate)
    this.floor = new RoomFloor(frameSeconds(rate))
    this.timeWith(rate)
    this.reset()
  }

  /** How long a frame is, and what follows from that, at this sample rate. */
  private timeWith(rate: number): void {
    this.centre = windowCentre(rate)
    this.hop = frameSeconds(rate)
    this.wait = settleWait(rate)
    this.ear.hop = this.hop
    this.voice.hop = this.hop
    this.floor.hop = this.hop
  }

  /** Takes the sample rate from whoever knows it, once frames are arriving. */
  private timeFrames(): void {
    if (typeof this.sampleRate !== 'function') return
    const rate = this.sampleRate()
    if (!(rate > 0)) return
    this.sampleRate = rate
    this.timeWith(rate)
    // The notes were given their verdict times before the rate was known.
    for (const r of [...this.tail, ...this.pass]) this.fit(r)
  }

  /** Playback speed (1 = normal). The windows are real time, so in song time they shrink when playing slower. */
  setSpeed(speed: number): void {
    this.speed = Math.max(0.1, speed)
    for (const r of [...this.tail, ...this.pass]) this.fit(r)
    this.joinCues()
  }

  private fit(r: Tracked): void {
    r.w = noteWindows(r.note.duration, this.judge, this.speed)
    r.settleAt = r.end + r.w.late + this.wait * this.speed
  }

  private fresh(note: ChartNote, index: number, inRange = true): Tracked {
    const r: Tracked = {
      group: { time: note.time, chordId: note.chordId, notes: [note] },
      note,
      index,
      start: note.time,
      end: note.time + note.duration,
      w: noteWindows(note.duration, this.judge, this.speed),
      settleAt: 0,
      status: inRange ? 'pending' : 'skipped',
      inRange,
      inTune: 0,
      outside: 0,
      swing: 0,
      voiced: 0,
      errors: [],
      octaves: 0,
      credited: 0,
      hole: 0,
      under: 0,
      recent: [],
      cents: null,
    }
    this.fit(r)
    return r
  }

  private newPass(inRange: (index: number) => boolean): void {
    this.pass = this.notes.map((n, i) => this.fresh(n, i, inRange(i)))
    this.byId = new Map(this.pass.map((r) => [r.note.id, r]))
    this.cursor = 0
    this.list()
  }

  private list(): void {
    this.open = [...this.tail, ...this.pass.filter((r) => r.inRange)]
  }

  private joinCues(): void {
    const quiet = VOICE.ownSoundQuiet * this.speed
    this.cueJoined = this.cues.map((c) => this.cues.some((o) => o !== c && o.time < c.time && o.time + o.duration > c.time - quiet))
  }

  reset(): void {
    this.tail = []
    this.range = null
    this.newPass(() => true)
    // The level heard a moment ago and the pitch on screen are not the run's: like the guitar side's
    // smoother they carry on, and start afresh only when the song's sound starts (`onPlaybackStart`).
    this.ear.reset()
    this.floor.reset()
    this.origin = 0
    this.begun = false
    this.lastSongTime = null
    this.lastHeard = null
    this.announce = null
    this.unreported = []
    this.cueHeard = this.cues.map(() => ({ before: false, seconds: 0 }))
    this.joinCues()
    this.countInFrom = null
    this.countInAttacks = []
    this.anchor = null
    this.tailAnchor = null
    this.passes = 0
    this.perfects = 0
    this.goods = 0
    this.misses = 0
    this.streak = 0
    this.maxStreak = 0
    this.starts = []
    this.barHits = []
    this.barResolved = []
    this.resolved = 0
    this.heardNotes = 0
    this.topTotal = 0
    this.topMissed = 0
    this.restTotal = 0
    this.restMissed = 0
    this.noteCents = []
    this.reasons = noReasons()
    this.octaveSum = 0
  }

  /**
   * Resets, and leaves out (skipped, not missed) every note that began before `songTime`. What is
   * heard before `songTime` from now on is the count-in.
   */
  seek(songTime: number): void {
    this.reset()
    this.origin = songTime
    for (const r of this.pass) {
      if (r.start >= songTime - VOICE.early * this.speed) continue
      r.inRange = false
      r.status = 'skipped'
    }
    this.list()
  }

  /** Limits scoring to the notes that start in [from, to) of song time (a section loop). Call after `reset` or `seek`. */
  setRange(from: number, to: number): void {
    this.range = { from, to }
    for (const r of this.pass) {
      r.inRange = r.start >= from - 1e-6 && r.start < to - 1e-6
      if (!r.inRange) r.status = 'skipped'
      else if (r.status === 'skipped') r.status = 'pending'
    }
    this.list()
  }

  /**
   * The loop wrapped: another pass over the range, the totals carry on. A note at the end of the old
   * pass whose sound cannot all have arrived yet (the frames lag the clock by the sound delay) stays
   * open, moved one loop length back to where its frames will now come in.
   */
  nextPass(): void {
    const range = this.range
    const length = range ? range.to - range.from : 0
    for (const r of this.tail) if (r.status === 'pending') this.settle(r)
    const open: Tracked[] = []
    for (const r of this.pass) {
      if (r.status !== 'pending') continue
      // Without a section there is no loop length to move a note back by: the pass is simply over.
      if (range && this.lastSongTime !== null && this.lastSongTime < r.settleAt) {
        r.start -= length
        r.end -= length
        r.settleAt -= length
        // What it has heard so far moves with it.
        if (r.first !== undefined) r.first -= length
        if (r.heldTo !== undefined) r.heldTo -= length
        open.push(r)
      } else {
        this.settle(r)
      }
    }
    this.passes++
    this.tail = open
    // The notes left open are measured from the pass they belong to; the new pass from nothing.
    this.tailAnchor = this.anchor
    this.anchor = null
    const before = this.pass
    this.newPass((i) => before[i].inRange)
  }

  /** Marks the whole run as not scored (no microphone): nothing counts, so `summary().total` is 0. */
  markUnscored(): void {
    this.reset()
    for (const r of this.pass) {
      r.inRange = false
      r.status = 'skipped'
    }
    this.list()
  }

  /** Called when the song's sound starts after the count-in: the level and the pitch on screen start afresh, as on the guitar side. */
  onPlaybackStart(): void {
    this.jump.reset()
    this.shown = []
  }

  /**
   * Settles the notes nothing more can count for. Returns the ones that were missed since the last
   * call, whoever settled them: frames settle notes as well (see `frame`), and the player shows a miss
   * only when it is told of one here. `Infinity` closes the run.
   */
  advance(songTime: number): VoiceNoteState[] {
    if (songTime === Number.POSITIVE_INFINITY) for (const h of this.ear.flush()) this.credit(h)
    const missed = [...this.unreported, ...this.settleDue(songTime)]
    this.unreported = []
    return missed
  }

  private settleDue(songTime: number): VoiceNoteState[] {
    const missed: VoiceNoteState[] = []
    if (this.tail.length) {
      for (const r of this.tail) {
        if (r.status !== 'pending' || r.settleAt > songTime) continue
        if (!this.settle(r)) missed.push(r)
      }
      if (this.tail.every((r) => r.status !== 'pending')) {
        this.tail = []
        this.list()
      }
    }
    while (this.cursor < this.pass.length) {
      const r = this.pass[this.cursor]
      if (r.status === 'pending') {
        if (r.settleAt > songTime) break
        if (!this.settle(r)) missed.push(r)
      }
      this.cursor++
    }
    return missed
  }

  /**
   * By how many octaves a note was sung away from where the note before it puts it; 0 when nothing is
   * asked. Any octave counts for a note by itself, which is what lets a low voice sing lanes set for a
   * high one. But a note written a whole number of octaves from the last note that counted in the
   * same turn is the same note to that rule, and the jump between the two was nothing at all: home,
   * the octave above, home came out as three notes in tune for a singer who held home and never moved
   * (every note perfect on the last steps of "Slides" and "Bigger jumps", the steps that end on the
   * octave). So such a note has to be sung as far from where it is written as the note it is measured
   * from was: the whole turn an octave down still counts, the octave left out does not.
   *
   * Only a note an octave from that one is held to this. A top note reached from any other note may
   * still be taken down an octave, and a new turn starts free.
   */
  private offOctave(r: Tracked, sung: number, anchor: Anchor | null): number {
    if (!anchor || anchor.turn !== this.turn[r.index]) return 0
    const written = r.note.midi - anchor.midi
    return written !== 0 && written % 12 === 0 ? sung - anchor.octave : 0
  }

  /** The octave a note has been sung in, by the frames that counted for it: whole octaves from where it is written. */
  private octaveOf(r: Tracked): number {
    return r.credited ? Math.round(r.octaves / r.credited) + 0 : 0
  }

  /**
   * Whether a note still being sung is, so far, an octave from where its turn puts it (`offOctave`).
   * The screen asks before there is a verdict: the bar of a jump that is not being sung must not fill,
   * nor the dot be ringed as on the note. The note before it may have no verdict yet either (that
   * takes a third of a second after its end); where that one has been sung so far then stands in.
   * Unless it is astray itself: such a note is on its way to a miss, and a miss is not what the next
   * note is measured from. Home held through home, octave, home left the last home empty until the
   * octave's miss was told, measured from "home, an octave under the octave".
   */
  private astray(r: Tracked): boolean {
    // A note left open from the pass before is past the line, and is not asked about.
    if (r.status !== 'pending' || r.credited === 0 || this.pass[r.index] !== r) return false
    const before = this.pass[r.index - 1]
    // At most the few notes that are still open are walked back through.
    const open = before && before.status === 'pending' && before.credited > 0 && !this.astray(before)
    const anchor = open ? { turn: this.turn[before.index], midi: before.note.midi, octave: this.octaveOf(before) } : this.anchor
    return this.offOctave(r, this.octaveOf(r), anchor) !== 0
  }

  /** Gives a note its verdict and adds it to the totals. Returns whether it counted. */
  private settle(r: Tracked): boolean {
    const s = this.speed
    const band = this.judge.band
    r.cents = median(r.errors)
    // A swing around the note has the note in its middle. A steady offset that the mean let through for
    // a moment (right after a step, when the frames of two pitches share the window) has not.
    if (r.cents !== null && Math.abs(r.cents) <= band) r.inTune += r.swing
    r.swing = 0
    const heard = r.voiced >= VOICE.silentShare * r.w.judged
    const sung = this.octaveOf(r)
    // A note left open from the pass before is measured from that pass.
    const old = this.tail.includes(r)
    const inTune = r.inTune >= r.w.need - 1e-9
    const off = inTune ? this.offOctave(r, sung, old ? this.tailAnchor : this.anchor) : 0
    if (inTune && off === 0) {
      r.status = 'hit'
      const share = Math.min(1, r.inTune / r.w.judged)
      // Let go: before the end, or in the middle and taken up again (a breath). Only looking at the end
      // made a note with a breath in it perfect on "Hold a note steady", where letting go early was not.
      // Both are read from the note's own time (see `counted`).
      const allowed = VOICE.sustainGap * s
      const letGo = !!this.judge.sustain && this.long[r.index] && (r.end - (r.heldTo ?? Number.NEGATIVE_INFINITY) > allowed || r.hole > allowed)
      const perfect = share >= VOICE.perfectShare && r.cents !== null && Math.abs(r.cents) <= this.perfectWithin && !letGo
      r.judgement = perfect ? 'perfect' : 'good'
      if (r.under >= VOICE.slideSeconds * s) r.reason = 'slid'
      if (perfect) this.perfects++
      else this.goods++
      this.streak++
      if (this.streak > this.maxStreak) this.maxStreak = this.streak
      this.announce = r.judgement
      if (r.first !== undefined) this.starts.push(r.first - r.start)
      this.octaveSum += sung
      const anchor = { turn: this.turn[r.index], midi: r.note.midi, octave: sung }
      if (old) this.tailAnchor = anchor
      else this.anchor = anchor
    } else {
      r.status = 'miss'
      // On the note, an octave from where the turn puts it: under it or over it by that octave, and
      // nothing of its bar stays filled.
      if (off !== 0) r.inTune = 0
      if (off !== 0) r.reason = off < 0 ? 'low' : 'high'
      else r.reason = !heard || r.cents === null ? 'silent' : r.cents < -band ? 'low' : r.cents > band ? 'high' : 'unsteady'
      this.misses++
      this.streak = 0
    }
    // What "the key sits too high" is read from. A top note counts towards it only when it was sung
    // under itself. One that was not heard used to count as well, and then the Coach moved a song down
    // for a singer the phone could not hear, or who did not sing. And the top three semitones are most
    // of a narrow tune (10 of the 17 notes of Hot Cross Buns), where a singer flat on every note misses
    // too: so the notes under the top are counted beside it, for the rule to compare with (`satHigh`).
    if (this.top[r.index]) {
      this.topTotal++
      if (r.status === 'miss' && r.reason === 'low') this.topMissed++
    } else {
      this.restTotal++
      if (r.status === 'miss') this.restMissed++
    }
    if (r.reason) this.reasons[r.reason]++
    if (r.cents !== null) this.noteCents.push(r.cents)
    this.resolved++
    if (heard || r.status === 'hit') this.heardNotes++
    if (this.hasBeats) {
      const bar = this.bars[r.index]
      this.barResolved[bar] = (this.barResolved[bar] ?? 0) + 1
      this.barHits[bar] = (this.barHits[bar] ?? 0) + (r.status === 'hit' ? 1 : 0)
    }
    return r.status === 'hit'
  }

  /** Index of the last open note that starts at or before `t`, or -1. */
  private indexAt(t: number): number {
    const open = this.open
    let lo = 0
    let hi = open.length - 1
    if (hi < 0 || open[0].start > t) return -1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (open[mid].start <= t) lo = mid
      else hi = mid - 1
    }
    return lo
  }

  /** Inside the guard of one of the app's own cues. */
  private muted(t: number): boolean {
    const s = this.speed
    for (const c of this.cues) {
      if (t >= c.time - VOICE.cueBefore * s && t <= c.time + c.duration + VOICE.cueAfter * s) return true
    }
    return false
  }

  /** Keeps track of whether each cue itself is coming back through the microphone. */
  private noteCue(h: Heard, seconds: number): void {
    const s = this.speed
    for (let i = 0; i < this.cues.length; i++) {
      const c = this.cues[i]
      if (h.at < c.time - VOICE.ownSoundQuiet * s) break
      if (h.at >= c.time + c.duration || Math.abs(centsFrom(h.midi, c.midi)) > VOICE.ownSoundCents) continue
      const state = this.cueHeard[i]
      if (h.at < c.time - VOICE.cueBefore * s) {
        if (!this.cueJoined[i]) state.before = true
      } else {
        state.first ??= h.at
        state.seconds += seconds
      }
    }
  }

  /**
   * The clicks of the count-in came back through the microphone, however late: a sound after at least
   * three of them at one lag (`detectSteadyBleed`). The player's own check asks for the sound within
   * 0.15 s of the click, which a wireless speaker a quarter of a second behind never is, and the cues
   * below are told by the sound-delay setting, which such a speaker's owner need not have measured:
   * the guide alone, 0.2 to 0.4 s late with the setting at its 60 ms, scored every note of a tune.
   *
   * What the tracker knows of the count-in is that it is a click a beat and that the run starts a beat
   * after the last one (Player.tsx, `start`; a test reads those lines there, because nothing else ties
   * the two). So the clicks are on the beat lines before the start, as far back as frames were heard,
   * and the lag is measured from those. The sound-delay setting is in the start and in every frame's
   * time alike, and so is in none of the lags.
   */
  private clicksHeard(): boolean {
    if (this.countInFrom === null) return false
    const s = this.speed
    const clicks: number[] = []
    for (let t = this.origin - this.beat; t >= this.countInFrom - 1e-6; t -= this.beat) clicks.push(t)
    return detectSteadyBleed(clicks, this.countInAttacks, BLEED_STEADY_SPREAD_SEC * s, BLEED_STEADY_MAX_LAG_SEC * s)
  }

  /**
   * True when the app's own sound was heard through the microphone as only a speaker plays it: the
   * clicks of the count-in at one steady lag (`clicksHeard`), or one of the chart's cues on its pitch,
   * from its start. With the guide switched on that means the guide is being scored (the player then
   * does not count the run); with the guide off the click and the cues are all there is to hear of the
   * app, and they are never credited, so the player has no reason to ask.
   */
  ownSoundHeard(): boolean {
    if (this.clicksHeard()) return true
    const s = this.speed
    return this.cues.some((c, i) => {
      const state = this.cueHeard[i]
      if (state.before || state.first === undefined) return false
      return state.first <= c.time + VOICE.ownSoundOnset * s && state.seconds >= Math.min(VOICE.ownSound * s, 0.6 * c.duration)
    })
  }

  /**
   * Outside the band, but swinging around the note: the mean of the note's own frames of the last
   * moments is inside it. Only frames sung during the note itself take part; what was credited from
   * before its start would turn a steady offset into a "swing" at every step of a semitone.
   */
  private swinging(r: Tracked, h: Heard, cents: number): boolean {
    if (Math.abs(cents) > VOICE.vibratoReach) return false
    const from = h.time - VOICE.vibratoMean
    const mean = steadyMean([...r.recent.filter((f) => f.time > from), { cents, seconds: h.seconds }])
    return mean !== null && Math.abs(mean) <= this.judge.band
  }

  private remember(r: Tracked, h: Heard, cents: number): void {
    r.recent.push({ time: h.time, cents, seconds: h.seconds })
    while (r.recent.length && r.recent[0].time <= h.time - VOICE.vibratoMean) r.recent.shift()
  }

  /** A frame that counts for a note: where it was sung, and when. Returns the note. */
  private counted(r: Tracked, h: Heard): Tracked {
    r.octaves += octavesFrom(h.midi, r.note.midi)
    r.credited++
    r.first ??= h.at
    // How far the note was held, and the longest it was let go on the way, are read from the frames of
    // its own time. A moment of it hummed before its time and the note then begun late is a late start,
    // which is free. And what counts for it after its end is lateness, or the next note on the same
    // pitch begun early after the breath a song writes between two lines: that is not this note taken
    // up again, and the breath before it was no hole in it (it cost the note its perfect).
    if (h.at >= r.start && h.at < r.end) {
      if (r.heldTo !== undefined) r.hole = Math.max(r.hole, h.at - r.heldTo)
      r.heldTo = h.at
    }
    return r
  }

  /**
   * Credit from before a note's start or after its end: lateness is not wrong pitch, but there is a
   * limit to it, and only what is inside the band itself counts.
   */
  private fromOutside(r: Tracked, h: Heard, seconds: number, inGap: boolean): boolean {
    if (r.outside >= r.w.outside || Math.abs(centsFrom(h.midi, r.note.midi)) > this.judge.band) return false
    const add = Math.min(seconds, r.w.outside - r.outside)
    r.inTune += add
    r.outside += add
    // In a rest there is no other note the frame was heard during.
    if (inGap) r.voiced += seconds
    this.counted(r, h)
    return true
  }

  /**
   * Still on the pitch of the note before, within the time lateness is allowed: that note held over (a
   * late singer, or a phone whose sound sync is off), not a slide up to the next one. It reads the same
   * to the ear on a rising line, and "you slid up to the notes" would be untrue of it.
   */
  private heldOver(before: Tracked | undefined, h: Heard): boolean {
    return !!before && h.at <= before.end + VOICE.late * this.speed && Math.abs(centsFrom(h.midi, before.note.midi)) <= this.judge.band
  }

  /**
   * Whether this heard frame is the one before it, held: a voice keeps its pitch from one frame to the
   * next, the click's kick drum does not, and what does not is not listened to (`heldFrom`).
   */
  private held(h: Heard): boolean {
    const last = this.lastHeard
    this.lastHeard = h
    return heldFrom(last, h, this.hop)
  }

  /** Gives one heard frame to the note it counts for, if any. Returns that note. */
  private credit(h: Heard): Tracked | null {
    if (!this.held(h)) return null
    const s = this.speed
    const t = h.at
    const seconds = h.seconds * s
    this.noteCue(h, seconds)
    // A frame that belongs to the end of the pass before is where that pass's cues were.
    const earlier = this.tail.length > 0 && this.range !== null && t < this.range.from
    if (this.muted(earlier && this.range ? t + this.range.to - this.range.from : t)) return null
    const i = this.indexAt(t)
    const here = i >= 0 ? this.open[i] : undefined
    const holder = here && t < here.end ? here : undefined
    const before = holder ? this.open[i - 1] : here
    const after = this.open[i + 1]
    const takes = (r: Tracked | undefined): r is Tracked => !!r && r.status === 'pending'
    const cents = takes(holder) ? centsFrom(h.midi, holder.note.midi) : 0
    if (takes(holder)) {
      holder.voiced += seconds
      if (cents < -VOICE.slideCents && t < holder.start + VOICE.slideWithin * s && !this.heldOver(before, h)) holder.under += seconds
      const onNote = Math.abs(cents) <= this.judge.band
      if (onNote || this.swinging(holder, h, cents)) {
        // What only the mean lets through is kept apart until the note is settled (see `settle`).
        if (onNote) holder.inTune += seconds
        else holder.swing += seconds
        holder.errors.push(cents)
        this.remember(holder, h, cents)
        return this.counted(holder, h)
      }
    }
    if (takes(before) && t <= before.end + before.w.late && this.fromOutside(before, h, seconds, !holder)) return before
    if (takes(after) && t >= after.start - after.w.early && this.fromOutside(after, h, seconds, !holder)) return after
    if (takes(holder)) {
      // Sung during the note and not on it: this is what "under the note" or "over the note" is read from.
      if (t >= holder.start + holder.w.onsetSkip) holder.errors.push(cents)
      this.remember(holder, h, cents)
    }
    return null
  }

  /**
   * The pitch for the dot on screen: the middle one of the last three shown, as the guitar side smooths
   * its indicator. What it is handed is a voice already (`ShownVoice`): a pitch that has been held.
   */
  private show(midi: number | null): number | null {
    if (midi === null) {
      this.shown.length = 0
      return null
    }
    this.shown.push(midi)
    if (this.shown.length > 3) this.shown.shift()
    return [...this.shown].sort((a, b) => a - b)[this.shown.length >> 1]
  }

  /**
   * One detector frame. `songTime` is the latency-compensated song position of the frame's stamp while
   * a run plays or counts in, null otherwise (then only the pitch on screen and the attack flag are
   * worked out). The settings the player hands over are the guitar's and are not read: neither its
   * clarity threshold nor its reference pitch. A voice is read against `VOICE.a4`, where the app's own
   * notes are, for the score and for the dot alike.
   */
  frame(frame: PitchFrame, songTime: number | null, _settings: FrameSettings): FrameOutcome {
    this.timeFrames()
    const isAttack = this.jump.push(frame.rms)
    if (songTime !== null) {
      if (songTime >= this.origin) this.begun = true
      else if (!this.begun) {
        this.floor.add(frame.rms)
        // The count-in: when it began, and what jumped in level during it (see `clicksHeard`).
        this.countInFrom ??= songTime
        if (isAttack) this.countInAttacks.push(songTime)
      }
    }
    this.ear.gate = this.floor.gate
    // The dot is a voice, not whatever has a pitch: with nobody singing, the click's kick drum is clear
    // and loud enough in every frame of its fall, and was drawn at the edge of the lanes on the beat.
    const midi = this.show(this.voice.push(isVoiced(frame, this.ear.gate) ? freqToMidi(frame.freq, VOICE.a4) : null, frame.time))
    if (songTime === null) return { midi, isAttack, matches: false, judgement: null }
    let matches = false
    // The pitch a frame reports is that of the middle of its window.
    for (const h of this.ear.listen(frame, songTime - this.centre * this.speed, VOICE.a4)) {
      const r = this.credit(h)
      // On a note, unless it is the note before again where its octave is written (see `astray`).
      if (r && !this.astray(r)) matches = true
    }
    this.lastSongTime = songTime
    // The frames are what a verdict rests on, so they settle notes too; the clock may be held up.
    this.unreported.push(...this.settleDue(songTime))
    const judgement = this.announce
    this.announce = null
    return { midi, isAttack, matches, judgement }
  }

  stateOfNote(noteId: number): VoiceNoteState | undefined {
    return this.byId.get(noteId)
  }

  progressOf(noteId: number): NoteProgress | undefined {
    const r = this.byId.get(noteId)
    if (!r) return undefined
    return {
      status: r.status,
      judgement: r.judgement,
      share: this.astray(r) ? 0 : Math.min(1, (r.inTune + r.swing) / r.w.judged),
      cents: r.cents,
      octave: this.octaveOf(r),
      reason: r.reason,
    }
  }

  private feedback(): VoiceFeedback {
    const hits = this.perfects + this.goods
    return {
      notes: hits + this.misses,
      hits,
      reasons: { ...this.reasons },
      octave: hits > 0 ? Math.round(this.octaveSum / hits) + 0 : 0,
      medianCents: median(this.noteCents),
    }
  }

  summary(): VoiceScoreSummary {
    let inPass = 0
    for (const r of this.pass) if (r.inRange) inPass++
    const hits = this.perfects + this.goods
    const judged = hits + this.misses
    return {
      score: voiceScore(this.perfects, this.goods),
      streak: this.streak,
      maxStreak: this.maxStreak,
      multiplier: 1,
      perfects: this.perfects,
      goods: this.goods,
      misses: this.misses,
      total: inPass * (this.passes + 1),
      judged,
      accuracy: judged > 0 ? hits / judged : 0,
      voice: this.feedback(),
    }
  }

  /** Accuracy per bar over every pass; a bar without a settled note reads 1. Empty without a beat grid. */
  private perBar(): number[] {
    const last = this.bars.reduce((m, b) => Math.max(m, b), 0)
    const out: number[] = []
    for (let b = 0; b <= last; b++) out.push(this.barResolved[b] ? (this.barHits[b] ?? 0) / this.barResolved[b] : 1)
    return out
  }

  toAttemptResult(opts: { playedTempo: number; targetTempo: number; speed: number; durationSec: number }): AttemptResult {
    const hits = this.perfects + this.goods
    // How long after its written start each note that counted was first on pitch. Reported as measured: it never fails a sung run.
    // From the count of hits at which the pass rule asks for the number (`meetsCriteria`), which is the
    // Coach's own constant: with fewer the rule does without it, and with that many and no number it
    // fails the run. Written here as a number of its own, the two could part, and every note right failed a check.
    const start = hits >= MIN_HITS_FOR_TIMING ? median(this.starts) : null
    const result: AttemptResult = {
      perfects: this.perfects,
      goods: this.goods,
      misses: this.misses,
      total: hits + this.misses,
      timingMedianMs: start === null ? null : start * 1000,
      timingStdevMs: null,
      coverage: this.resolved > 0 ? this.heardNotes / this.resolved : 1,
      durationSec: opts.durationSec,
      playedTempo: opts.playedTempo,
      targetTempo: opts.targetTempo,
      speed: opts.speed,
      voice: { medianCents: median(this.noteCents), topMissed: this.topMissed, topTotal: this.topTotal, restTotal: this.restTotal, restMissed: this.restMissed },
    }
    if (this.hasBeats && this.notes.length > 0) result.perBar = this.perBar()
    return result
  }
}
