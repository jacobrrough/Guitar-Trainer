import 'fake-indexeddb/auto'
import { liveQuery } from 'dexie'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, recordResult, type ScoreRecord, type SongRecord } from '../../db/db'
import { defaultRange } from '../../music/keys'
import { BUILT_IN_SONGS } from '../../songs'
import { VOCAL_SONGS } from '../../songs/vocal'
import { getOrCreateTodaySession, recordSongPlay, startFirstSteps } from '../../training/coach'
import { exportTrainingData, importTrainingData, loadLearnerModel, loadProfile, peekProfile, resetTrainingData, saveProfile } from '../../training/store'
import type { AttemptResult, Profile } from '../../training/types'
import { saveVoiceRange } from '../../training/voiceProfile'
import { CalibrationDialog } from './CalibrationDialog'
import { calibrationAdvice } from './calibration'
import {
  SINGING_CARD,
  SONGS_NOT_READY,
  SOUND_CARD,
  deviceHoldsSinging,
  exportFileName,
  formatError,
  holdsSinging,
  importStatusText,
  pickBackup,
  resetAndSay,
  restoreAndSay,
  restoreBackup,
  syncWords,
  wantsSongsToSing,
  type RestoreSteps,
} from './dataSection'
import { IMPORT_DONE_FOR_SET_UP } from './importConfirm'
import { SET_UP_NOTICE_MS, clearSetUpNotice, setUpDoor, setUpNotice, takeSetUpNotice } from '../onboarding/wizardState'
import { songCards, startLevel } from '../sing/singPage'
import { SettingsPage } from './SettingsPage'

/**
 * The singing side is switched by hand in this file, not by the release constant: the cases below say
 * what the screens do with it off and with it on, and have to keep saying so on the day it is released.
 */
const side = vi.hoisted(() => ({ on: false }))
vi.mock('../../app/features', () => ({ VOICE_RELEASED: false, voiceEnabled: () => side.on }))

/**
 * Installing the guitar's starter songs renders each of them, which takes seconds. A restore needs
 * their rows and their bundled ids, not their sound: here each is written as a light row, one numbered
 * row a song, in the order the app installs them.
 */
vi.mock('../../songs', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../songs')>()
  const { db: database } = await import('../../db/db')
  return {
    ...real,
    installBuiltInSongs: async () => {
      const have = new Set((await database.songs.orderBy('builtinId').uniqueKeys()).map(String))
      for (const song of real.BUILT_IN_SONGS) {
        if (have.has(song.id)) continue
        const row = { title: song.title, artist: song.artist, audioType: 'audio/wav', audioName: `${song.id}.wav`, duration: song.chart.duration, chart: song.chart, source: 'builtin', bpm: song.bpm, builtinId: song.id, createdAt: 1, updatedAt: 1, bestScores: {}, lastLevel: null, lastSpeed: 1, playCount: 0 }
        await database.songs.add(row as never)
      }
    },
  }
})

describe('dataSection helpers', () => {
  it('builds a dated export file name', () => {
    expect(exportFileName(new Date(2026, 0, 5, 23, 59))).toBe('guitar-trainer-training-2026-01-05.json')
    expect(exportFileName(new Date(2026, 10, 18))).toBe('guitar-trainer-training-2026-11-18.json')
  })

  it('describes import counts', () => {
    expect(importStatusText({ attempts: 12, skills: 3 })).toBe('Imported 12 attempts and 3 skill ratings.')
    expect(importStatusText({ attempts: 1, skills: 1 })).toBe('Imported 1 attempt and 1 skill rating.')
  })

  it('formats errors', () => {
    expect(formatError(new Error('bad file'))).toBe('bad file')
    expect(formatError('oops')).toBe('oops')
    expect(formatError(42)).toBe('Something went wrong.')
    expect(formatError(new Error(''))).toBe('Something went wrong.')
  })
})

/** What a learner reads of a drawn component: its text, one piece per element. */
function textOf(html: string): string[] {
  return html
    .split(/<[^>]*>/)
    .map((piece) => piece.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&'))
    .filter((piece) => piece.trim() !== '')
}

/** Switches the singing side on for one test. */
function voiceSideOn(): void {
  side.on = true
}

afterEach(() => {
  side.on = false
})

const SET_UP = { experience: 'new', placementDoneAt: 5 } as const

describe('a picked backup file', () => {
  /** A stand-in for a picked file that counts how often it is read. */
  function picked(text: string | Error): { reads: number; text(): Promise<string> } {
    const file = {
      reads: 0,
      text: async () => {
        file.reads++
        if (text instanceof Error) throw text
        return text
      },
    }
    return file
  }

  it('closing the picker without a file picks nothing', async () => {
    expect(await pickBackup(undefined, true)).toBeUndefined()
    expect(await pickBackup(undefined, false)).toBeUndefined()
  })

  it('with one instrument the question is the same for every file, so the file is not read before the yes', async () => {
    const file = picked(JSON.stringify({ version: 1 }))
    expect(await pickBackup(file, false)).toEqual({ file, backup: null })
    expect(file.reads).toBe(0)
  })

  it('with the singing side on the file is looked at, so the question can say what it replaces', async () => {
    const guitar = picked(JSON.stringify({ version: 1 }))
    expect(await pickBackup(guitar, true)).toEqual({ file: guitar, backup: { version: 1, singing: false } })
    const both = picked(JSON.stringify({ version: 2, profiles: [{ id: 1 }, { id: 2 }] }))
    expect((await pickBackup(both, true))?.backup).toEqual({ version: 2, singing: true })
  })

  it('a file that cannot be read or is no backup still waits for the yes, with the general question', async () => {
    const broken = picked(new Error('gone'))
    expect(await pickBackup(broken, true)).toEqual({ file: broken, backup: null })
    const other = picked('hello')
    expect(await pickBackup(other, true)).toEqual({ file: other, backup: null })
  })

  /** A stand-in for the look at the device that counts how often it is asked. */
  function device(answer: boolean | Error): { asked: number; holds(): Promise<boolean> } {
    const d = {
      asked: 0,
      holds: async () => {
        d.asked++
        if (answer instanceof Error) throw answer
        return answer
      },
    }
    return d
  }
  const NEWER_NO_SINGER = JSON.stringify({ version: 2, profiles: [{ id: 1 }] })

  it('a newer backup without singing clears the singing here, so the device is asked whether it has any', async () => {
    const file = picked(NEWER_NO_SINGER)
    expect(await pickBackup(file, true, device(false).holds)).toEqual({ file, backup: { version: 2, singing: false }, singerHere: false })
    expect(await pickBackup(file, true, device(true).holds)).toEqual({ file, backup: { version: 2, singing: false }, singerHere: true })
  })

  it('a device that cannot be asked is taken to have singing: the question then says the most, never too little', async () => {
    const file = picked(NEWER_NO_SINGER)
    expect((await pickBackup(file, true, device(new Error('closed')).holds))?.singerHere).toBe(true)
  })

  it('the device is not asked for a file whose question does not depend on it, nor while the singing side is off', async () => {
    const d = device(false)
    await pickBackup(picked(JSON.stringify({ version: 1 })), true, d.holds)
    await pickBackup(picked(JSON.stringify({ version: 2, profiles: [{ id: 2 }] })), true, d.holds)
    await pickBackup(picked('hello'), true, d.holds)
    await pickBackup(picked(NEWER_NO_SINGER), false, d.holds)
    expect(d.asked).toBe(0)
  })
})

describe('whether a device has singing to lose', () => {
  it('a singer who has been through the set-up, or easy notes alone', () => {
    expect(holdsSinging(SET_UP)).toBe(true)
    expect(holdsSinging({ voice: { range: defaultRange('lower', 1) } })).toBe(true)
  })

  it('not a singing profile that merely exists, or was only begun', () => {
    expect(holdsSinging({})).toBe(false)
    expect(holdsSinging({ voice: {} })).toBe(false)
    expect(holdsSinging({ experience: 'new' })).toBe(false)
    expect(holdsSinging({ voice: { tiredOn: '2026-11-20' } })).toBe(false)
  })

  describe('asked of the device itself', () => {
    beforeEach(async () => {
      await db.delete()
      await db.open()
    })

    it('a device that only plays the guitar has none, and asking writes nothing', async () => {
      await loadProfile()
      expect(await deviceHoldsSinging()).toBe(false)
      expect(await db.profile.count()).toBe(1)
    })

    it('a device whose singer has found their easy notes has', async () => {
      await saveVoiceRange(defaultRange('higher', 1))
      expect(await deviceHoldsSinging()).toBe(true)
    })

    it('a device with a set-up singer has; a singing profile that was only ever loaded has not', async () => {
      await loadProfile('voice')
      expect(await deviceHoldsSinging()).toBe(false)
      await saveProfile({ ...(await loadProfile('voice')), ...SET_UP })
      expect(await deviceHoldsSinging()).toBe(true)
    })
  })
})

describe('songs to sing after an import', () => {
  it('belong on the device when the singing side is on and the singer has been through the set-up', () => {
    expect(wantsSongsToSing(true, SET_UP)).toBe(true)
  })

  it('not while the singing side is off, whatever the backup held', () => {
    expect(wantsSongsToSing(false, SET_UP)).toBe(false)
  })

  it('not for a singing profile that only exists: the set-up writes the songs when it is finished', () => {
    expect(wantsSongsToSing(true, {})).toBe(false)
    expect(wantsSongsToSing(true, { experience: 'new' })).toBe(false)
    expect(wantsSongsToSing(true, { placementDoneAt: 5 })).toBe(false)
  })

  /** Stand-ins for the store and the song installer that write down the order they are called in. */
  function steps(over: Partial<RestoreSteps> = {}): { log: string[]; steps: RestoreSteps } {
    const log: string[] = []
    return {
      log,
      steps: {
        importData: async (json) => {
          log.push(`import ${json}`)
          return { attempts: 12, skills: 3 }
        },
        singerIsSetUp: async () => {
          log.push('ask')
          return true
        },
        installSongs: async () => {
          log.push('install')
        },
        ...over,
      },
    }
  }

  it('the singer is looked for after the import, in what the import left, and then the songs are written', async () => {
    const run = steps()
    expect(await restoreBackup('FILE', run.steps)).toEqual({ attempts: 12, skills: 3 })
    expect(run.log).toEqual(['import FILE', 'ask', 'install'])
  })

  it('no singer, no songs', async () => {
    const run = steps({ singerIsSetUp: async () => false })
    expect(await restoreBackup('FILE', run.steps)).toEqual({ attempts: 12, skills: 3 })
    expect(run.log).toEqual(['import FILE'])
  })

  it('a file that is refused writes nothing', async () => {
    const run = steps({
      importData: async () => {
        throw new Error('Unsupported training data version')
      },
    })
    await expect(restoreBackup('FILE', run.steps)).rejects.toThrow('Unsupported training data version')
    expect(run.log).toEqual([])
  })

  it('songs that could not be written do not turn a finished import into an error: they are written when first opened', async () => {
    const run = steps({
      installSongs: async () => {
        throw new Error('no room')
      },
    })
    expect(await restoreBackup('FILE', run.steps)).toEqual({ attempts: 12, skills: 3 })
  })

  it('the songs the file names are written first, so that every row of the import finds its song', async () => {
    const run = steps()
    run.steps.songsFirst = async (json) => void run.log.push(`songs for ${json}`)
    expect(await restoreBackup('FILE', run.steps)).toEqual({ attempts: 12, skills: 3 })
    expect(run.log).toEqual(['songs for FILE', 'import FILE', 'ask', 'install'])
  })

  it('when those songs cannot be written nothing is replaced, and the learner is told so in plain words', async () => {
    const run = steps()
    run.steps.songsFirst = async () => {
      throw new Error('QuotaExceededError: the render worker gave up')
    }
    await expect(restoreBackup('FILE', run.steps)).rejects.toThrow(SONGS_NOT_READY)
    expect(run.log).toEqual([])
    expect(SONGS_NOT_READY).toMatch(/nothing was changed/)
    expect(SONGS_NOT_READY).toMatch(/try again/i)
    expect(SONGS_NOT_READY).not.toMatch(/wrong|fail|error/i)
  })

  it('says that the data is in the moment it is, before the songs are seen to', async () => {
    const run = steps()
    const counts = await restoreBackup('FILE', run.steps, (imported) => void run.log.push(`in: ${imported.attempts}`))
    expect(counts).toEqual({ attempts: 12, skills: 3 })
    expect(run.log).toEqual(['import FILE', 'in: 12', 'ask', 'install'])
  })

  it('says nothing of the kind for a file that was refused', async () => {
    const run = steps({
      importData: async () => {
        throw new Error('Unsupported training data version')
      },
    })
    await expect(restoreBackup('FILE', run.steps, () => void run.log.push('in'))).rejects.toThrow()
    expect(run.log).toEqual([])
  })

  describe('on a real device', () => {
    const singer = (extra: Partial<Profile> = {}) => ({ ...SET_UP, ...extra })
    const sungRows = async () => (await db.songs.toArray()).filter((s) => s.instrument === 'voice')

    /** A backup of a device with a guitarist and, when asked, a singer. Leaves the database empty. */
    async function backupWith(voice: Partial<Profile> | null): Promise<string> {
      await loadProfile()
      if (voice) await saveProfile({ ...(await loadProfile('voice')), ...voice })
      const json = await exportTrainingData()
      await db.delete()
      await db.open()
      return json
    }

    beforeEach(async () => {
      await db.delete()
      await db.open()
    })

    it('a backup with a singer brings every song to sing with it', async () => {
      const json = await backupWith(singer())
      voiceSideOn()
      await restoreBackup(json)
      expect((await sungRows()).map((s) => s.builtinId).sort()).toEqual(VOCAL_SONGS.map((s) => s.id).sort())
    })

    it('nothing of singing is written while the singing side is off', async () => {
      const json = await backupWith(singer())
      await restoreBackup(json)
      expect(await db.songs.count()).toBe(0)
    })

    it('a backup whose singer never finished the set-up brings no songs', async () => {
      const json = await backupWith({})
      voiceSideOn()
      await restoreBackup(json)
      expect(await db.songs.count()).toBe(0)
    })

    it('a guitar backup on a device with a singer leaves the singer, and the songs are there afterwards', async () => {
      const guitarOnly = JSON.stringify({ ...JSON.parse(await backupWith(null)), version: 1, profiles: undefined })
      await saveProfile({ ...(await loadProfile('voice')), ...singer() })
      voiceSideOn()
      await restoreBackup(guitarOnly)
      expect((await loadProfile('voice')).experience).toBe('new')
      expect(await sungRows()).toHaveLength(VOCAL_SONGS.length)
    })
  })
})

/**
 * Song progress names a song by the number of its row, and a backup holds no songs. On another phone
 * the same song has another number: the restore writes the bundled songs the file names first, and the
 * import then reads every song number of the file on this device. These are the cases a review ran
 * against the app as it was, where sung progress on Hot Cross Buns ended up on Ode to Joy.
 */
describe('a backup put in on another phone', () => {
  const SETTINGS = { calibratedAt: 1 }
  const GUITAR_SET_UP = { experience: 'new', handedness: 'right', guitarType: 'acoustic', dailyMinutes: 10 } as const
  const SINGER_SET_UP = { experience: 'played', dailyMinutes: 10, goalSongId: 'sing-ode-to-joy' } as const
  const T0 = 1_700_000_000_000
  const clean = (over: Partial<AttemptResult> = {}): AttemptResult => ({ perfects: 20, goods: 0, misses: 0, total: 20, timingMedianMs: 5, timingStdevMs: 10, coverage: 1, durationSec: 30, playedTempo: 80, targetTempo: 80, speed: 1, ...over })
  const sungClean = () => clean({ voice: { medianCents: 3, topMissed: 0 } })
  const byBuiltin = async (id: string): Promise<SongRecord> => (await db.songs.where('builtinId').equals(id).first())!
  let made = 100

  async function wipe(): Promise<void> {
    await db.delete()
    await db.open()
  }

  /** A song the learner brought themselves: a row with a chart and no bundled id. Resolves to its number. */
  async function ownSong(title: string): Promise<number> {
    const chart = BUILT_IN_SONGS[0].chart
    const row = { title, artist: 'me', audioType: 'audio/wav', audioName: `${title}.wav`, duration: chart.duration, chart, source: 'midi', bpm: 90, createdAt: ++made, updatedAt: 2, bestScores: {}, lastLevel: null, lastSpeed: 1, playCount: 0 }
    return (await db.songs.add(row as never)) as number
  }

  /** Each song item by the song its number names on this device now: `name [side]` to the levels held. */
  async function progress(): Promise<Record<string, string[]>> {
    const out: Record<string, string[]> = {}
    for (const item of await db.songItems.toArray()) {
      const row = await db.songs.get(item.songId)
      const name = row ? `${row.builtinId ?? row.title} [${row.instrument ?? 'guitar'}]` : 'no song'
      ;(out[name] ??= []).push(`level ${item.level} held by ${item.instrument ?? 'guitar'}`)
    }
    return out
  }

  /**
   * The old phone, through the app's own set-up: the guitar first (the starter songs), a run of Ode to
   * Joy, `own` songs of the learner's own, then the singing set-up and two songs sung.
   */
  async function oldPhone(own: number): Promise<{ json: string; earned: Record<string, string[]> }> {
    await wipe()
    await startFirstSteps(GUITAR_SET_UP, T0)
    await recordSongPlay(await byBuiltin('ode-to-joy'), 1, clean(), SETTINGS, T0 + 1000)
    for (let i = 0; i < own; i++) await ownSong(`My song ${i + 1}`)
    await saveVoiceRange({ low: 48, high: 60, easy: 52, source: 'measured', at: 1 })
    await startFirstSteps(SINGER_SET_UP, T0 + 2000, 'voice')
    await recordSongPlay(await byBuiltin('sing-hot-cross-buns'), 2, sungClean(), SETTINGS, T0 + 3000)
    await recordSongPlay(await byBuiltin('sing-mary-lamb'), 0, sungClean(), SETTINGS, T0 + 4000)
    return { json: await exportTrainingData(), earned: await progress() }
  }

  const EARNED = {
    'ode-to-joy [guitar]': ['level 1 held by guitar'],
    'sing-hot-cross-buns [voice]': ['level 2 held by voice'],
    'sing-mary-lamb [voice]': ['level 0 held by voice'],
  }

  beforeEach(wipe)

  it('two songs of their own on the old phone, the guitar set-up first on the new one: every song keeps its own progress', async () => {
    const { json, earned } = await oldPhone(2)
    expect(earned).toEqual(EARNED)
    const thereBuns = (await byBuiltin('sing-hot-cross-buns')).id
    await wipe()
    await startFirstSteps(GUITAR_SET_UP)
    voiceSideOn()
    await restoreBackup(json)
    // The songs to sing sit two rows further up here than they did there.
    expect((await byBuiltin('sing-hot-cross-buns')).id).toBe(thereBuns - 2)
    expect(await progress()).toEqual(EARNED)
    // Milestones and runs name the songs of this device as well.
    const songIds = new Set([(await byBuiltin('ode-to-joy')).id, (await byBuiltin('sing-hot-cross-buns')).id, (await byBuiltin('sing-mary-lamb')).id])
    for (const run of (await db.attempts.toArray()).filter((a) => a.kind === 'song')) expect(songIds.has(run.songId!)).toBe(true)
    for (const m of (await db.milestones.toArray()).filter((x) => x.type === 'song')) {
      expect(songIds.has(m.songId!)).toBe(true)
      expect(m.key).toBe(`song:${m.songId}:${m.value}`)
    }
    // The singer is set up and the switch is on, so the whole library of songs to sing is there.
    expect((await db.songs.toArray()).filter((r) => r.instrument === 'voice')).toHaveLength(VOCAL_SONGS.length)
  })

  it('the import first, on an empty phone: the starter songs are written before it, then the songs that were sung', async () => {
    const { json } = await oldPhone(0)
    await wipe()
    voiceSideOn()
    await restoreBackup(json)
    const rows = await db.songs.toArray()
    // The guitar's songs first, as the guitar set-up would have written them.
    expect(rows.slice(0, BUILT_IN_SONGS.length).map((r) => r.builtinId)).toEqual(BUILT_IN_SONGS.map((song) => song.id))
    expect(await progress()).toEqual(EARNED)
    expect(Object.keys((await loadLearnerModel()).songItems)).toEqual([`${(await byBuiltin('ode-to-joy')).id}:1`])
    expect(Object.keys((await loadLearnerModel('voice')).songItems)).toHaveLength(2)
  })

  it('a guitar learner moving phones, the import first: progress stays with the starter song, and nothing of singing is written', async () => {
    await startFirstSteps(GUITAR_SET_UP, T0)
    await recordSongPlay(await byBuiltin('ode-to-joy'), 1, clean(), SETTINGS, T0 + 1000)
    await recordSongPlay(await byBuiltin('twinkle-twinkle'), 0, clean(), SETTINGS, T0 + 2000)
    const json = await exportTrainingData()
    await wipe()
    // A song of their own came first on the new phone, so every starter song sits one row further down.
    await ownSong('Brought along')
    voiceSideOn()
    await restoreBackup(json)
    expect(await progress()).toEqual({ 'ode-to-joy [guitar]': ['level 1 held by guitar'], 'twinkle-twinkle [guitar]': ['level 0 held by guitar'] })
    expect((await db.songs.toArray()).filter((r) => r.instrument === 'voice')).toEqual([])
    expect(await db.profile.get(2)).toBeUndefined()
  })

  it("guitar progress on a song of the learner's own does not land on the song to sing that holds its number here", async () => {
    await startFirstSteps(GUITAR_SET_UP, T0)
    const mine = await ownSong('My song')
    await recordSongPlay((await db.songs.get(mine))!, 1, clean(), SETTINGS, T0 + 500)
    await saveVoiceRange({ low: 48, high: 60, easy: 52, source: 'measured', at: 1 })
    await startFirstSteps(SINGER_SET_UP, T0 + 2000, 'voice')
    await recordSongPlay(await byBuiltin('sing-hot-cross-buns'), 1, sungClean(), SETTINGS, T0 + 3000)
    const json = await exportTrainingData()
    await wipe()
    await startFirstSteps(GUITAR_SET_UP)
    voiceSideOn()
    await restoreBackup(json)
    // That number is a song to sing on this phone.
    expect((await db.songs.get(mine))?.instrument).toBe('voice')
    expect(await progress()).toEqual({ 'sing-hot-cross-buns [voice]': ['level 1 held by voice'] })
    expect(Object.keys((await loadLearnerModel()).songItems)).toEqual([])
    // The run of the learner's own song is still history. It names no song here.
    const runs = (await db.attempts.toArray()).filter((a) => a.kind === 'song')
    expect(runs).toHaveLength(2)
    expect(runs.filter((a) => a.instrument === undefined).map((a) => a.songId)).toEqual([undefined])
  })

  it('with the singing side off: the songs that sung progress hangs on are written all the same, and no other song to sing', async () => {
    const { json } = await oldPhone(0)
    await wipe()
    await startFirstSteps(GUITAR_SET_UP)
    await restoreBackup(json)
    expect(await progress()).toEqual(EARNED)
    expect((await db.songs.toArray()).filter((r) => r.instrument === 'voice').map((r) => r.builtinId).sort()).toEqual(['sing-hot-cross-buns', 'sing-mary-lamb'])
  })

  it('a file that is refused brings no songs', async () => {
    const { json } = await oldPhone(0)
    await wipe()
    await expect(restoreBackup(JSON.stringify({ ...JSON.parse(json), version: 3 }))).rejects.toThrow('Unsupported training data version')
    expect(await db.songs.count()).toBe(0)
  })

  it('on the phone it was made on: a backup, a reset of singing, and the backup put back leave every training row as it was', async () => {
    const { json } = await oldPhone(2)
    voiceSideOn()
    const tables = ['skillStates', 'songItems', 'attempts', 'sessions', 'tests', 'profile', 'milestones', 'lessons'] as const
    const dump = async () => Object.fromEntries(await Promise.all(tables.map(async (t) => [t, await db.table(t).toArray()])))
    const before = await dump()
    const songs = (await db.songs.toArray()).map((r) => [r.id, r.builtinId])
    await resetTrainingData('voice')
    expect((await loadLearnerModel('voice')).songItems).toEqual({})
    await restoreBackup(json)
    expect(await dump()).toEqual(before)
    expect((await db.songs.toArray()).map((r) => [r.id, r.builtinId])).toEqual(songs)
  })

  /**
   * The best run of each level, the count of plays and the level sung last are kept on the song's row,
   * where the song page and the library read them, and a backup holds no songs. The backup now says
   * what each bundled song remembered, and the restore puts it back on the row the song has here.
   */
  describe('what a song remembers', () => {
    const run = (level: number, over: Partial<ScoreRecord> = {}): ScoreRecord => ({ level, score: 2000, accuracy: 1, maxStreak: 20, perfects: 20, goods: 0, misses: 0, speed: 1, date: T0, ...over })
    const remembered = async (id: string) => (({ bestScores, playCount, lastLevel, lastSpeed }) => ({ bestScores, playCount, lastLevel, lastSpeed }))(await byBuiltin(id))

    /** One run of a song as the song page saves it: the Coach's rows, and the result on the song's row. */
    async function playedOnThePage(id: string, levelIndex: number, result: ScoreRecord, at: number, sung = false): Promise<void> {
      await recordSongPlay(await byBuiltin(id), levelIndex, sung ? sungClean() : clean(), SETTINGS, at)
      await recordResult((await byBuiltin(id)).id, result)
    }

    /** What the library and the song page show of the songs to sing: each song's levels with their best runs, its plays, and the level it opens on. */
    async function singerSees(): Promise<unknown> {
      const rows = (await db.songs.toArray()).filter((r) => r.instrument === 'voice')
      const voice = (await peekProfile('voice')).voice
      const { now, later } = songCards(VOCAL_SONGS, voice, rows)
      const opensOn = Object.fromEntries(rows.map((r) => [r.builtinId, startLevel(r.lastLevel)]))
      return { cards: [...now, ...later].map((card) => ({ id: card.id, levels: card.levels, plays: card.plays, sung: card.sung })), opensOn }
    }

    /** A singer with two songs sung on the song page, one of them twice and on two levels. */
    async function singer(): Promise<void> {
      await startFirstSteps(GUITAR_SET_UP, T0)
      await saveVoiceRange({ low: 48, high: 60, easy: 52, source: 'measured', at: 1 })
      await startFirstSteps(SINGER_SET_UP, T0 + 2000, 'voice')
      await playedOnThePage('sing-hot-cross-buns', 0, run(1, { perfects: 14, goods: 4, misses: 2 }), T0 + 3000, true)
      await playedOnThePage('sing-hot-cross-buns', 2, run(3), T0 + 4000, true)
      await playedOnThePage('sing-mary-lamb', 1, run(2, { perfects: 9, goods: 6, misses: 5 }), T0 + 5000, true)
    }

    it('reset singing, then the backup put back on the same device: the song page and the library show what they showed', async () => {
      await singer()
      voiceSideOn()
      const json = await exportTrainingData()
      const showed = await singerSees()
      expect(JSON.stringify(showed)).toContain('Sung 2 times')
      expect(JSON.stringify(showed)).toContain('Best so far: 20 of 20 notes')
      await resetTrainingData('voice')
      // The reset takes it, as it should: this is what stayed gone before backups carried it.
      expect(await singerSees()).not.toEqual(showed)
      expect(await remembered('sing-hot-cross-buns')).toEqual({ bestScores: {}, playCount: 0, lastLevel: null, lastSpeed: 1 })
      await restoreBackup(json)
      expect(await singerSees()).toEqual(showed)
      expect((await remembered('sing-hot-cross-buns')).lastLevel).toBe(3)
      // Each level a song item calls sung has its best run on the page again.
      for (const item of Object.values((await loadLearnerModel('voice')).songItems)) {
        const row = (await db.songs.get(item.songId))!
        expect(row.bestScores[String(item.level + 1)], `${row.builtinId} level ${item.level}`).toBeDefined()
      }
    })

    it('a singer moving phones, the import first on an empty phone: the songs are written, then they remember what was sung', async () => {
      await singer()
      voiceSideOn()
      const json = await exportTrainingData()
      const showed = await singerSees()
      await wipe()
      await restoreBackup(json)
      expect(await singerSees()).toEqual(showed)
    })

    it('a guitar learner moving phones keeps the best scores on the starter songs, with the plays and the level played last', async () => {
      await startFirstSteps(GUITAR_SET_UP, T0)
      await playedOnThePage('ode-to-joy', 1, run(2, { score: 1500, speed: 0.75 }), T0 + 1000)
      await playedOnThePage('ode-to-joy', 3, run(4, { score: 900, perfects: 8, goods: 6, misses: 6 }), T0 + 2000)
      await playedOnThePage('twinkle-twinkle', 0, run(1), T0 + 3000)
      const there = { ode: await remembered('ode-to-joy'), twinkle: await remembered('twinkle-twinkle') }
      expect(there.ode).toMatchObject({ playCount: 2, lastLevel: 4, lastSpeed: 1 })
      expect(Object.keys(there.ode.bestScores)).toEqual(['2', '4'])
      const json = await exportTrainingData()
      await wipe()
      // A song of their own came first on the new phone, so every starter song sits one row further down.
      const mine = await ownSong('Brought along')
      await restoreBackup(json)
      expect(await remembered('ode-to-joy')).toEqual(there.ode)
      expect(await remembered('twinkle-twinkle')).toEqual(there.twinkle)
      // A starter song that was never played is as new, and the song they brought is untouched.
      expect(await remembered('open-strings-groove')).toEqual({ bestScores: {}, playCount: 0, lastLevel: null, lastSpeed: 1 })
      expect((await db.songs.get(mine))!.playCount).toBe(0)
      expect((await db.songs.toArray()).filter((r) => r.instrument === 'voice')).toEqual([])
    })

    it('a starter song that was only ever played from the library, with no run the Coach kept, is written first and remembers it', async () => {
      await startFirstSteps(GUITAR_SET_UP, T0)
      await recordResult((await byBuiltin('twinkle-twinkle')).id, run(1, { score: 700 }))
      const there = await remembered('twinkle-twinkle')
      const json = await exportTrainingData()
      await wipe()
      await restoreBackup(json)
      expect(await remembered('twinkle-twinkle')).toEqual(there)
    })

    it('a newer backup without singing, put in on a phone that sings: the singing is gone as the question said, and no song still says it was sung', async () => {
      // The backup of a phone that only ever played the guitar.
      await startFirstSteps(GUITAR_SET_UP, T0)
      await playedOnThePage('ode-to-joy', 1, run(2, { score: 1500 }), T0 + 1000)
      const json = await exportTrainingData()
      const odeThere = await remembered('ode-to-joy')
      await wipe()
      // This phone sings, and two of its songs were sung on the song page.
      await singer()
      voiceSideOn()
      expect(JSON.stringify(await singerSees())).toContain('Sung 2 times')
      const rowsBefore = (await db.songs.toArray()).map((r) => [r.id, r.builtinId])
      await restoreBackup(json)
      // The singer is gone: the file held none. So is everything the songs to sing remembered of them.
      expect(await deviceHoldsSinging()).toBe(false)
      const sung = (await db.songs.toArray()).filter((r) => r.instrument === 'voice')
      expect(sung.length).toBeGreaterThan(0)
      for (const row of sung) expect({ bestScores: row.bestScores, playCount: row.playCount, lastLevel: row.lastLevel, lastSpeed: row.lastSpeed }, row.builtinId).toEqual({ bestScores: {}, playCount: 0, lastLevel: null, lastSpeed: 1 })
      expect(JSON.stringify(await singerSees())).not.toMatch(/Sung \d|Best so far/)
      // The songs themselves are kept, each under its number, and the guitar's say what the backup says.
      expect((await db.songs.toArray()).map((r) => [r.id, r.builtinId])).toEqual(rowsBefore)
      expect(await remembered('ode-to-joy')).toEqual(odeThere)
    })
  })

  /**
   * What the learner meets after a move is the next day's plan. Said without row numbers (a song by
   * its bundled id), it has to be the plan the old phone would have made: before progress followed
   * its song, Hot Cross Buns, sung clean, was planned on the new phone as a song never sung.
   */
  describe('the day planned after the move', () => {
    const NEXT_DAY = new Date(T0 + 2 * 24 * 60 * 60 * 1000)

    async function planned(instrument: 'guitar' | 'voice'): Promise<string[]> {
      const session = await getOrCreateTodaySession({ settings: SETTINGS, now: NEXT_DAY, instrument })
      return Promise.all(
        session.plan.blocks.map(async (block) => {
          if (block.kind === 'song') return `song ${(await db.songs.get(block.songId))?.builtinId}, level ${block.level}, ${block.passes ?? 1} times: ${block.reason}`
          if (block.kind === 'test') return `check ${block.test}`
          return `${block.kind} ${block.skillId} ${JSON.stringify(block.params)}, ${block.reps} rounds`
        }),
      )
    }

    it.each([['voice' as const], ['guitar' as const]])('for %s it is the day the old phone would have planned', async (instrument) => {
      const { json } = await oldPhone(2)
      voiceSideOn()
      const there = await planned(instrument)
      // A plan with a song in it: otherwise this would compare two days of exercises.
      expect(there.some((line) => line.startsWith('song '))).toBe(true)
      await wipe()
      await startFirstSteps(GUITAR_SET_UP)
      await restoreBackup(json)
      expect(await planned(instrument)).toEqual(there)
    })
  })
})

/**
 * With the singing side showing, a reset of singing takes the singer away and the shell sends the
 * learner to the singing set-up a few milliseconds later. "Singing training data reset." was on the
 * screen for one of them. So the line is left for the set-up, at the moment the work is done and before
 * anything else is waited for: the shell does not wait either.
 */
describe('saying that it is done on the screen the learner lands on', () => {
  afterEach(clearSetUpNotice)

  /** A reset and a place to leave a line that write down what they were asked, in order. */
  function tools(reset: (side: string | undefined) => Promise<void> = async () => undefined) {
    const log: string[] = []
    return {
      log,
      reset: async (side: 'guitar' | 'voice' | undefined) => {
        await reset(side)
        log.push(`reset ${side ?? 'everything'}`)
      },
      leave: (line: string) => void log.push(`leave "${line}"`),
    }
  }

  it('a reset of singing with the singing side showing: done first, then the line is left for the set-up', async () => {
    const kit = tools()
    expect(await resetAndSay('voice', 'voice', kit)).toBe('Singing training data reset.')
    expect(kit.log).toEqual(['reset voice', 'leave "Singing training data reset."'])
  })

  it('a reset of both does the same, in its own words', async () => {
    const kit = tools()
    expect(await resetAndSay('both', 'voice', kit)).toBe('Guitar and singing training data reset.')
    expect(kit.log).toEqual(['reset everything', 'leave "Guitar and singing training data reset."'])
  })

  it('a reset that leaves the learner where they are leaves no line: the screen shows it itself', async () => {
    for (const [scope, showing] of [['guitar', 'voice'], ['guitar', 'guitar'], ['voice', 'guitar'], ['both', 'guitar'], [undefined, 'guitar']] as const) {
      const kit = tools()
      await resetAndSay(scope, showing, kit)
      expect(kit.log, `${scope} with ${showing} showing`).toEqual([`reset ${scope === 'guitar' || scope === 'voice' ? scope : 'everything'}`])
    }
  })

  it('a reset that did not happen says nothing anywhere', async () => {
    const kit = tools(async () => {
      throw new Error('no room')
    })
    await expect(resetAndSay('voice', 'voice', kit)).rejects.toThrow('no room')
    expect(kit.log).toEqual([])
  })

  it('on a real device the line waits for the set-up that the shell opens next', async () => {
    await db.delete()
    await db.open()
    await saveProfile({ ...(await loadProfile('voice')), ...SET_UP })
    expect(await resetAndSay('both', 'voice')).toBe('Guitar and singing training data reset.')
    expect(await db.profile.get(2)).toBeUndefined()
    expect(setUpNotice()).toBe('Guitar and singing training data reset.')
  })

  describe('after an import', () => {
    function restore(): { log: string[]; steps: RestoreSteps; leave: (line: string) => void } {
      const log: string[] = []
      const steps: RestoreSteps = {
        importData: async () => {
          log.push('import')
          return { attempts: 12, skills: 3 }
        },
        singerIsSetUp: async () => {
          log.push('ask')
          return false
        },
        installSongs: async () => undefined,
      }
      return { log, steps, leave: (line) => void log.push(`leave "${line}"`) }
    }

    it('a newer backup put in while the singing side is showing may take the singer: the line is left the moment the data is in', async () => {
      const run = restore()
      expect(await restoreAndSay('FILE', { version: 2, singing: false }, 'voice', run.steps, run.leave)).toEqual({ attempts: 12, skills: 3 })
      // Before the songs are seen to: the shell sends the learner on as soon as the singer is gone.
      expect(run.log).toEqual(['import', `leave "${IMPORT_DONE_FOR_SET_UP}"`, 'ask'])
    })

    it('a guitar backup leaves the singer, and an import with the guitar showing sends nobody anywhere: no line is left', async () => {
      for (const [backup, showing] of [[{ version: 1, singing: false }, 'voice'], [{ version: 2, singing: false }, 'guitar'], [null, 'voice']] as const) {
        const run = restore()
        await restoreAndSay('FILE', backup, showing, run.steps, run.leave)
        expect(run.log).toEqual(['import', 'ask'])
      }
    })

    it('a file that was refused leaves no line', async () => {
      const run = restore()
      run.steps.importData = async () => {
        throw new Error('Unsupported training data version')
      }
      await expect(restoreAndSay('FILE', { version: 2, singing: true }, 'voice', run.steps, run.leave)).rejects.toThrow()
      expect(run.log).toEqual([])
    })
  })

  /**
   * The shell does not wait for the screen that made the change: it watches the singing profile and
   * opens the set-up the moment the singer is gone. A reset has said its line by then. An import has
   * not: once its data is in it still brings stored tempos in line, and only then comes back. So the
   * set-up can be up before the line is left, and has to say it all the same.
   */
  describe('with the shell watching the singer, as it does on a device', () => {
    const AT = { voiceOn: true, instrument: 'voice' as const, pathname: '/settings' }

    /** The shell's door and the set-up behind it: what happened, in the order it happened. */
    function shell(): { log: string[]; close(): void } {
      const log: string[] = []
      let stop = () => {}
      const door = liveQuery(() => peekProfile('voice')).subscribe((singer) => {
        if (setUpDoor(AT, singer) !== 'set-up' || log.includes('the set-up opens')) return
        log.push('the set-up opens')
        stop = takeSetUpNotice((line) => void log.push(`the set-up says "${line}"`))
      })
      return {
        log,
        close: () => {
          door.unsubscribe()
          stop()
        },
      }
    }
    const settled = () => new Promise((resolve) => setTimeout(resolve, 50))

    beforeEach(async () => {
      await db.delete()
      await db.open()
      voiceSideOn()
    })

    /** A newer backup with no singer in it, and a singer on the device for it to take away. */
    async function backupWithoutSinger(): Promise<string> {
      const json = await exportTrainingData()
      await saveProfile({ ...(await loadProfile('voice')), ...SET_UP })
      return json
    }

    it('an import that takes the singer: the set-up opens and says that the backup was loaded', async () => {
      const json = await backupWithoutSinger()
      const device = shell()
      try {
        await settled()
        expect(device.log).toEqual([])
        await restoreAndSay(json, { version: 2, singing: false }, 'voice')
        await settled()
        expect(device.log).toEqual(['the set-up opens', `the set-up says "${IMPORT_DONE_FOR_SET_UP}"`])
        // Said, and taken: nothing is left for a set-up opened later.
        expect(setUpNotice()).toBeNull()
      } finally {
        device.close()
      }
    })

    it('an import that comes back only after the set-up is up: the set-up says the line when it arrives', async () => {
      const json = await backupWithoutSinger()
      // The import of the device, back a moment after its data is in: what the work after it takes on a phone.
      const slow: RestoreSteps = {
        importData: async (file) => {
          const counts = await importTrainingData(file)
          await settled()
          return counts
        },
        singerIsSetUp: async () => false,
        installSongs: async () => undefined,
      }
      const device = shell()
      try {
        const importing = restoreAndSay(json, { version: 2, singing: false }, 'voice', slow)
        await new Promise((resolve) => setTimeout(resolve, 25))
        // The singer is gone and the import has not come back: the set-up is up, with nothing to say yet.
        expect(device.log).toEqual(['the set-up opens'])
        await importing
        expect(device.log).toEqual(['the set-up opens', `the set-up says "${IMPORT_DONE_FOR_SET_UP}"`])
        expect(setUpNotice()).toBeNull()
      } finally {
        device.close()
      }
    })

    it.each([
      ['voice', 'Singing training data reset.'],
      ['both', 'Guitar and singing training data reset.'],
    ] as const)('a reset of %s: the set-up opens and says so', async (scope, line) => {
      await saveProfile({ ...(await loadProfile('voice')), ...SET_UP })
      const device = shell()
      try {
        await settled()
        expect(await resetAndSay(scope, 'voice')).toBe(line)
        await settled()
        expect(device.log).toEqual(['the set-up opens', `the set-up says "${line}"`])
      } finally {
        device.close()
      }
    })

    it('an import that leaves a singer who is set up: no set-up opens, and the line lapses unsaid', async () => {
      await saveProfile({ ...(await loadProfile('voice')), ...SET_UP })
      const json = await exportTrainingData()
      const device = shell()
      try {
        await restoreAndSay(json, { version: 2, singing: true }, 'voice')
        await settled()
        expect(device.log).toEqual([])
        expect(setUpNotice(Date.now() + SET_UP_NOTICE_MS + 1)).toBeNull()
      } finally {
        device.close()
      }
    })
  })
})

describe('the words of the sound sync', () => {
  const noop = () => {}
  const draw = (instrument?: 'guitar' | 'voice') => textOf(renderToStaticMarkup(createElement(CalibrationDialog, { onClose: noop, onResult: noop, instrument })))

  it('for the guitar the dialog opens as it always did, letter for letter', () => {
    const guitar = [
      'Sync your sound',
      '✕',
      'You will hear 8 clicks. Rest your fingers lightly across the strings so they do not ring, and ',
      'strum on each click',
      '. The app measures how long your sound takes to arrive and lines up the scoring to match.',
      'Use the speakers or headphones you normally play with, and keep the phone where you usually keep it.',
      'Start',
    ]
    expect(draw()).toEqual(guitar)
    expect(draw('guitar')).toEqual(guitar)
  })

  it('for the guitar every later line is the one it always was', () => {
    const words = syncWords()
    expect(syncWords('guitar')).toBe(words)
    expect(words.ready).toBe('Get ready…')
    expect(words.running).toBe('Strum on every click…')
    expect(words.result(120)).toEqual(['Your sound reaches the app about ', '120 ms', ' after the beat.'])
    expect(words.heard(8, 8, true)).toBe('8 of 8 clicks heard.')
    expect(words.heard(5, 8, false)).toBe('5 of 8 clicks heard. The gap varied a lot between clicks, so this is rough: measure again and strum right on each click.')
    expect(words.use(120)).toBe('Use 120 ms')
    expect(words.advice(1, 8, 0.05)).toBe(calibrationAdvice(1, 8, 0.05))
    expect(words.advice(1, 8, 0.002)).toBe(calibrationAdvice(1, 8, 0.002))
  })

  it('a singer is asked to let the phone listen, or to clap along', () => {
    const text = draw('voice')
    expect(text.join('')).toContain('Let the phone listen to its own clicks, or clap along with them')
    expect(text[0]).toBe('Sync your sound')
    expect(text.at(-1)).toBe('Start')
  })

  it('nothing a singer reads here speaks of a guitar, of strumming or of playing, and no line asks for more force', () => {
    const words = syncWords('voice')
    const all = [
      ...words.intro(8),
      words.place,
      words.ready,
      words.running,
      ...words.result(120),
      words.heard(8, 8, true),
      words.heard(5, 8, false),
      words.use(120),
      words.advice(1, 8, 0.05),
      words.advice(1, 8, 0.002),
      ...draw('voice'),
    ]
    for (const line of all) expect(line).not.toMatch(/guitar|strum|string|\bplay|harder|louder|wrong|failed|push|belt/i)
  })

  it('a singer is given no number of milliseconds to make sense of', () => {
    const words = syncWords('voice')
    expect([...words.result(120), words.use(120)].join(' ')).not.toMatch(/\d|\bms\b/)
  })

  it('a singer whose clicks were not heard is told how many were, and what to do about a noisy room', () => {
    const words = syncWords('voice')
    expect(words.advice(3, 8, 0.002)).toMatch(/3 of 8 clicks/)
    expect(words.advice(3, 8, 0.05)).toMatch(/noisy/i)
    expect(words.heard(5, 8, false)).toMatch(/^5 of 8 clicks heard\. /)
  })
})

describe('the Singing card of Settings', () => {
  const draw = () => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(SettingsPage)))

  it('is not there while the singing side is off, and nothing else on the page speaks of singing', () => {
    const html = draw()
    expect(html.includes('data-testid="singing-settings"')).toBe(false)
    expect(textOf(html).filter((line) => /\bsing|voice|easy notes/i.test(line))).toEqual([])
  })

  it('is there once the singing side is on, with the headphones switch', () => {
    voiceSideOn()
    const html = draw()
    expect(html.includes('data-testid="singing-settings"')).toBe(true)
    const text = textOf(html)
    expect(text).toContain(SINGING_CARD.title)
    expect(text).toContain(SINGING_CARD.headphones)
    expect(SINGING_CARD.headphones).toBe('I use headphones')
  })

  it('the rest of the page is the same with the singing side on', () => {
    const before = textOf(draw())
    voiceSideOn()
    const after = textOf(draw())
    // The data card speaks of both instruments then (its own tests); everything before it is unchanged.
    const upTo = before.indexOf('Your data')
    expect(upTo).toBeGreaterThan(0)
    expect(after.filter((line) => before.slice(0, upTo).includes(line)).slice(0, upTo)).toEqual(before.slice(0, upTo))
  })

  it('says nothing unkind and asks for no force', () => {
    for (const line of Object.values(SINGING_CARD)) expect(line).not.toMatch(/wrong|failed|tone deaf|louder|push|belt/i)
  })
})

/**
 * The first card of Settings is the guitar's speaker switch ("It stops the microphone from mistaking
 * the song for your playing"). Right under it the Singing card tells a singer without headphones the
 * opposite: sing to a click and a starting note. So once somebody can sing, the switch says whose it is.
 */
describe('the Sound card of Settings, once somebody can sing', () => {
  const draw = () => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(SettingsPage)))
  const LABEL = 'Playing through the phone speaker (no headphones)'
  const HINT = 'Turn this on if the sound comes out of your phone or computer speaker. It stops the microphone from mistaking the song for your playing. Headphones still score best.'

  it('keeps the guitar words letter for letter, with the singing side off and on', () => {
    for (const on of [false, true]) {
      side.on = on
      const text = textOf(draw()).map((line) => line.replace(/\s+/g, ' ').trim())
      expect(text).toContain(LABEL)
      expect(text).toContain(HINT)
    }
  })

  it('says nothing more while the singing side is off', () => {
    expect(textOf(draw())).not.toContain(SOUND_CARD.whose)
  })

  it('with the singing side on, one line says whose switch it is, between the guitar words and the Singing card', () => {
    voiceSideOn()
    const text = textOf(draw()).map((line) => line.replace(/\s+/g, ' ').trim())
    const at = text.indexOf(SOUND_CARD.whose)
    expect(at).toBeGreaterThan(text.indexOf(HINT))
    expect(at).toBeLessThan(text.indexOf(SINGING_CARD.title))
    expect(text.filter((line) => line === SOUND_CARD.whose)).toHaveLength(1)
  })

  it('the line names the guitar, tells a singer they do not need the switch, and says what they sing to instead', () => {
    expect(SOUND_CARD.whose).toBe('This switch is for playing guitar. Singing does not need it: without headphones you sing to a click and your starting note.')
    // The same remedy, in the same words, as the Singing card under it gives.
    expect(SINGING_CARD.headphonesOff).toContain('you sing to a click and your starting note')
    // It does not claim the switch has no effect on a sung run: the microphone is still opened as the switch says.
    expect(SOUND_CARD.whose).not.toMatch(/does not use|has no effect|is ignored/i)
    expect(SOUND_CARD.whose).not.toMatch(/wrong|failed|tone deaf|louder|push|belt/i)
  })
})
