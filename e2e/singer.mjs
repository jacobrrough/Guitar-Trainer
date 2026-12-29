/**
 * The virtual singer: the browser check of the singing side. A voice that is computed, not recorded
 * from a person, sings into the app through the virtual microphone, in step with the song, and the app
 * has to hear it through its real audio worklet and judge it on screen with the real player. Singing
 * that is in tune must count, in whatever octave; singing that is flat, and not singing at all, must
 * not; and the app must never mark its own sound.
 *
 *   node e2e/singer.mjs                     builds the app, then runs
 *   SKIP_BUILD=1 node e2e/singer.mjs        uses the build in dist/ (it must be from this very code)
 *   BASE_URL=http://localhost:4173 node e2e/singer.mjs
 *   ONLY=hidden,flat node e2e/singer.mjs    only the checks named (see `NAMES`): `hidden`, `switches`, a
 *                                           take of the early proof, or a part of the walk (`today`);
 *                                           `proof` and `walk` name all of either. A name that is no
 *                                           check stops the run
 *   E2E_OUTPUT=<folder> node e2e/singer.mjs screenshots and takes go there, not to e2e/output
 *   SKIP_TAKES=1 node e2e/singer.mjs        uses the takes already in that folder (they must be from this very code)
 *   JOBS=1 node e2e/singer.mjs              the two parts one after the other, not side by side (see `JOBS`)
 *
 * The singing side is released: every device has it. The pages here are still opened with
 * localStorage 'gt.voice' = '1', for one reason: the key is what makes the hidden page /voice-check
 * exist, and the early proof and the seeded learners of the walk are on that page. One check makes sure
 * that without the key the page is not there to open, and the part `first-screen` opens its brand-new
 * device without it, as a new person's device is.
 *
 * The takes are rendered by src/features/play/voice/e2eVoiceFixtures.test.ts from the exercises and
 * songs the app builds, on every run, and scored there first. The app under test has to be built from
 * the same code, as for the virtual student (e2e/student.mjs): the early proof compares the exercise
 * on screen, and its notes one by one, with what the takes were sung for, and the walk compares every
 * stored run with what its take was sung for.
 *
 * The script is a list of parts (`PARTS`), each a function that is handed the rig: the browser, the
 * address of the app, and the takes.
 * 1. The early proof on the hidden page /voice-check: one generated exercise in the real player, sung
 *    in every way that matters (in tune, flat, nobody, the app's own sound, headphones in and out).
 * 2. The walk: what a person does on the singing side, from the first screen of a brand-new device to
 *    the tuner back on the guitar side, in named parts that each start on a fresh device (`WALK`).
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { BROWSER_ARGS, OUT, fixtureUrl, installVirtualMicrophone, readFixture, renderFixtures, startPreview, storeRows } from './lib/virtualMic.mjs'

const require = createRequire(import.meta.url)
const { chromium, devices } = require('playwright')

const DEVICE = process.env.DEVICE ? devices[process.env.DEVICE] : null
if (process.env.DEVICE && !DEVICE) throw new Error(`Unknown device ${process.env.DEVICE}`)
const SUFFIX = process.env.DEVICE ? `-${process.env.DEVICE.replace(/\s+/g, '_')}` : ''
const ONLY = process.env.ONLY ? process.env.ONLY.split(',').map((s) => s.trim()) : null
mkdirSync(OUT, { recursive: true })

const SETTINGS_KEY = 'guitar-trainer.settings.v1'
/**
 * The virtual microphone stands for a device whose sound takes about 270 ms to come back (see
 * e2e/lib/virtualMic.mjs). The virtual student has the app measure that with "Sync your sound"; here
 * the setting is simply made, because what is under test is the singing, not the measuring.
 */
const RIG_LATENCY_MS = 270

/** Which part of the check a line of the log belongs to, while two parts run side by side (see `main`). */
const running = new AsyncLocalStorage()

function log(...args) {
  const part = running.getStore()
  console.log(new Date().toISOString().slice(11, 19), ...(part ? [`[${part}]`] : []), ...args)
}

const failures = []
function check(ok, message) {
  log(ok ? '  ok  ' : '  FAIL', message)
  if (!ok) failures.push(message)
}

const oneLine = (text) => (text ?? '').replace(/\s+/g, ' ').trim()

/**
 * Runs in the page before the app: keeps the range the app has its pitch detector listen in, so a
 * check can read it back. The app gives the range to a microphone it opens afresh with the audio
 * worklet itself, and changes it afterwards in messages to that worklet, which may name one edge only
 * (the tuner moves the lower one). Each entry is the whole range as it stands after a change.
 */
function watchDetector() {
  const told = (window.__detector = [])
  let range = {}
  const note = (change) => {
    for (const edge of ['minFreq', 'maxFreq']) if (typeof change[edge] === 'number') range[edge] = change[edge]
    told.push({ ...range })
  }
  const post = MessagePort.prototype.postMessage
  MessagePort.prototype.postMessage = function (message, ...rest) {
    if (message && message.type === 'configure' && (typeof message.minFreq === 'number' || typeof message.maxFreq === 'number')) note(message)
    return post.call(this, message, ...rest)
  }
  const Worklet = window.AudioWorkletNode
  window.AudioWorkletNode = class extends Worklet {
    constructor(context, name, options) {
      super(context, name, options)
      const given = options?.processorOptions
      if (name !== 'pitch-processor' || !given) return
      range = {}
      note(given)
    }
  }
}

/** Runs in the page before the app, after the virtual microphone: the browser refuses the microphone, as when "Don't allow" was tapped. */
function refuseMicrophone() {
  navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'))
}

/**
 * Runs in the page before the app, after the virtual microphone: a phone with no headphones in it.
 * Whatever the app plays through Web Audio comes out of the speaker, and so it is in the microphone
 * a moment later, quieter. That is the count-in: the app clicks four times and listens for its own
 * clicks. (The song itself comes from an <audio> element and is not carried over here; the takes sung
 * "over the speaker" have it in them already.)
 *
 * `late` is how many seconds the speaker itself takes: nothing for the phone's own, a quarter of a
 * second for a wireless one.
 */
function bareSpeaker({ late }) {
  const virtual = navigator.mediaDevices.getUserMedia
  // The room between speaker and microphone: an audio context of its own, so that nothing in it is
  // taken for the app's sound.
  let room = null
  let air = null
  /** Where the app's sound enters the room: the air itself, or the speaker's own delay before it. */
  let speaker = null
  const ensure = () => {
    if (room) return
    room = new AudioContext()
    air = room.createGain()
    air.gain.value = 0.3
    speaker = air
    if (late > 0) {
      speaker = room.createDelay(1)
      speaker.delayTime.value = late
      speaker.connect(air)
    }
  }
  const taps = new WeakMap()
  const connect = AudioNode.prototype.connect
  AudioNode.prototype.connect = function (target, ...rest) {
    if (target instanceof AudioDestinationNode && this.context instanceof AudioContext && this.context !== room) {
      let tap = taps.get(this.context)
      if (!tap) {
        ensure()
        tap = this.context.createMediaStreamDestination()
        taps.set(this.context, tap)
        room.createMediaStreamSource(tap.stream).connect(speaker)
      }
      connect.call(this, tap)
    }
    return connect.call(this, target, ...rest)
  }
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    const stream = await virtual(constraints)
    ensure()
    await room.resume()
    const mic = room.createMediaStreamDestination()
    room.createMediaStreamSource(stream).connect(mic)
    air.connect(mic)
    return mic.stream
  }
}

/**
 * A fresh device with the preview key stored (unless `voice` is false) and the settings given, looking
 * at `route`. The key decides one thing, whether the hidden page /voice-check exists: the singing side
 * itself is there with it and without.
 * The settings are written once, before the app first reads them: what the app
 * stores afterwards (it turns "I use headphones" off by itself) must be what is read back.
 * `microphone: false` is a device that will not hand its microphone over; `speaker: true` one whose
 * microphone hears its own speaker during the count-in, and `speaker: { late: 0.25 }` one that hears a
 * speaker which is that many seconds late (see `bareSpeaker`).
 */
async function openDevice(rig, route, { settings = {}, voice = true, microphone = true, speaker = false } = {}) {
  const context = await rig.browser.newContext({ ...(DEVICE ?? { viewport: { width: 1280, height: 800 } }), permissions: ['microphone'] })
  await installVirtualMicrophone(context)
  if (speaker) await context.addInitScript(bareSpeaker, { late: speaker === true ? 0 : speaker.late })
  if (!microphone) await context.addInitScript(refuseMicrophone)
  await context.addInitScript(watchDetector)
  await context.addInitScript(
    ({ key, settings, voice }) => {
      if (sessionStorage.getItem('singer-seeded')) return
      sessionStorage.setItem('singer-seeded', '1')
      if (voice) localStorage.setItem('gt.voice', '1')
      localStorage.setItem(key, JSON.stringify(settings))
    },
    { key: SETTINGS_KEY, settings: { latencyMs: RIG_LATENCY_MS, ...settings }, voice },
  )
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
  page.on('console', (msg) => msg.type() === 'error' && errors.push(`console: ${msg.text()}`))
  await page.goto(`${rig.base}/#${route}`)
  return { context, page, errors }
}

const storedSettings = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}'), SETTINGS_KEY)
const noticeOf = async (page) => ((await page.getByTestId('player-notice').count()) ? oneLine(await page.getByTestId('player-notice').innerText()) : null)
const guideIsOn = async (page) => (await page.getByTestId('guide-toggle').getAttribute('aria-pressed')) === 'true'
/** The range the detector was last told to listen in, in Hz; null when it was never told. */
const detectorOf = (page) => page.evaluate(() => window.__detector[window.__detector.length - 1] ?? null)
const hz = (d) => (d ? `${Math.round(d.minFreq)} to ${Math.round(d.maxFreq)} Hz` : 'never set')
const textOf = async (page, id) => ((await page.getByTestId(id).count()) ? oneLine(await page.getByTestId(id).innerText()) : null)

/** Taps the microphone button and waits until it reads `on` or `off`. */
async function tapMicrophone(page, state) {
  await page.getByRole('button', { name: /^Microphone/ }).click()
  await page.getByRole('button', { name: state === 'on' ? /^Microphone on/ : /^Microphone off/ }).waitFor({ timeout: 10000 })
}

/**
 * Everything the app has stored in one of its object stores; nothing when it never made its database.
 * (Asked first, because opening a database that is not there would make an empty one in the app's name.)
 */
async function storedRows(page, store) {
  const made = await page.evaluate(async () => (await indexedDB.databases()).some((d) => d.name === 'guitar-trainer'))
  return made ? storeRows(page, store) : []
}

/** Waits until the song has reached `seconds` (the position of the player's own sound). */
async function songAt(page, seconds) {
  await page.waitForFunction((t) => (document.querySelector('audio')?.currentTime ?? 0) >= t, seconds, { timeout: 60000, polling: 50 })
}

// ---------------------------------------------------------------------------------------------------
// Part 1: the early proof. One generated exercise ("Match a note") in the real player, on /voice-check.
// ---------------------------------------------------------------------------------------------------

/** /voice-check with the player ready and its guide track there, on a fresh device (`options`: what kind of device, see `openDevice`). */
async function openVoiceCheck(rig, settings = {}, options = {}) {
  const device = await openDevice(rig, '/voice-check', { ...options, settings })
  await device.page.waitForSelector('[data-testid="voice-check"]', { timeout: 20000 })
  await device.page.waitForSelector('[data-testid="start"]', { timeout: 20000 })
  // The guide track is rendered after the page has opened; the switch for it appears when it is there.
  await device.page.waitForSelector('[data-testid="guide-toggle"]', { timeout: 20000 })
  return device
}

/**
 * Sings one take from the start button to the result and reads the result off the page. `during`
 * runs while the song plays. The result is on the page for every run, counted or not. `name` is what
 * the run is called in the log and in its screenshot, when one take is sung in more than one run.
 */
async function singTake(rig, page, take, during, name = take) {
  const { voiceCheck } = rig.fixtures
  await page.evaluate((url) => window.__student.arm(url), fixtureUrl(rig.base, voiceCheck.takes[take].file))
  await page.getByTestId('start').click()
  if (during) await during()
  const result = page.getByTestId('voice-check-result')
  await result.waitFor({ timeout: Math.round(voiceCheck.seconds * 1000) + 60000 })
  const read = {
    verdict: await result.getAttribute('data-verdict'),
    hits: Number(await textOf(page, 'voice-check-hits')),
    total: Number(await textOf(page, 'voice-check-total')),
    // What the Coach makes of the round (a note that is on the note but not spot on counts for less than one).
    accuracy: Number((await result.getAttribute('data-accuracy')) ?? Number.NaN),
    line: await textOf(page, 'voice-check-line'),
    tip: await textOf(page, 'voice-check-tip'),
    card: await textOf(page, 'no-score'),
    cardVerdict: (await page.getByTestId('no-score').count()) ? await page.getByTestId('no-score').getAttribute('data-verdict') : null,
    notice: await noticeOf(page),
  }
  log(`     ${name}: ${read.hits} of ${read.total} notes, accuracy ${read.accuracy}, ${read.verdict}${read.tip ? ` | tip: ${read.tip}` : ''}${read.notice ? ` | notice: ${read.notice}` : ''}`)
  await page.screenshot({ path: path.join(OUT, `singer-check-${name}${SUFFIX}.png`) })
  return read
}

/** "Try again" on the card of a run that did not count: the player is back at its start button, the old result gone. */
async function tryAgain(page) {
  await page.getByTestId('no-score-retry').click()
  await page.getByTestId('voice-check-result').waitFor({ state: 'detached', timeout: 5000 })
  await page.waitForSelector('[data-testid="start"]', { timeout: 10000 })
}

/** From this accuracy on the Coach calls a round clean (docs/SINGING.md §9: what singing in tune must reach). */
const CLEAN = 0.85

/**
 * A second run in the same player came out as a clean round of its own: every note of the exercise on
 * the note, and no more notes than the exercise has. Counts left over from the run before would show
 * as more notes than there are, misses left over as an accuracy that is not clean.
 */
const cleanRoundOfItsOwn = (rig, read) => read.total === rig.fixtures.voiceCheck.notes && read.hits === read.total && read.accuracy >= CLEAN && read.accuracy <= 1

const noErrors = (errors, take) => check(errors.length === 0, `${take}: no console errors${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`)

/** The takes of the early proof, by the name of the take each sings. */
const TAKES = {
  // A bare phone, no headphones: the speaker's click and starting notes are in the microphone with the singer.
  async 'octave-down'(rig) {
    const { context, page, errors } = await openVoiceCheck(rig)
    check(!(await guideIsOn(page)), 'no headphones: the guide voice starts off')
    const ready = oneLine(await page.getByTestId('player-exercise').innerText())
    check(/guide off/.test(ready) && !/guitar/i.test(ready), `the ready screen speaks of the guide, not of a guitar ("${ready.slice(0, 160)}")`)
    const read = await singTake(rig, page, 'octave-down', async () => {
      // In the middle of the first answer: the lanes with the dot on the bar.
      await songAt(page, 5.5)
      await page.screenshot({ path: path.join(OUT, `singer-check-lanes${SUFFIX}.png`) })
      // With the guide off nothing of the app can score, so a change of devices is nobody's business.
      await page.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event('devicechange')))
      await page.waitForTimeout(500)
      check((await noticeOf(page)) === null, 'guide off: a change of headphones or speaker in the middle of the run says nothing')
    })
    check(read.total === rig.fixtures.voiceCheck.notes, `every note on screen was judged (${read.total} of ${rig.fixtures.voiceCheck.notes})`)
    check(read.verdict === 'counted', `sung in tune an octave below the lanes, the run counts (${read.verdict})`)
    check(read.total > 0 && read.hits >= Math.ceil(read.total * 0.85), `sung in tune an octave below the lanes is heard as on the note (${read.hits} of ${read.total})`)
    check(read.accuracy >= CLEAN, `and the Coach would call it a clean round (accuracy ${read.accuracy}, clean from ${CLEAN})`)
    check(/^You were on the note for \d+ of \d+ notes?\.$/.test(read.line ?? ''), `the result is said in a singer's words ("${read.line}")`)
    check(/octave lower/.test(read.tip ?? '') && /counts/.test(read.tip ?? ''), `and the singer is told the lower octave counts ("${read.tip}")`)
    // This take lies from D2 to F#2 (73 to 93 Hz), under the lowest string of a guitar; a voice has no notes where a guitar's highest are.
    const listening = await detectorOf(page)
    check(!!listening && listening.minFreq <= 73 && listening.maxFreq >= 200 && listening.maxFreq <= 1200, `the detector listened where a voice is, the octave below the lanes included (${hz(listening)})`)
    // The page is for checking. A round sung here must not turn up in anybody's practice record.
    const saved = { attempts: (await storedRows(page, 'attempts')).length, sessions: (await storedRows(page, 'sessions')).length, skills: (await storedRows(page, 'skillStates')).length }
    check(saved.attempts + saved.sessions + saved.skills === 0, `the check page saves nothing of a round that counted (${saved.attempts} attempts, ${saved.sessions} sessions, ${saved.skills} skill states)`)
    // The detector is one for the whole app: whoever opens the microphone next must find a guitar's range again.
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await page.waitForSelector('[data-testid="voice-check"]', { state: 'detached', timeout: 10000 })
    const left = await detectorOf(page)
    check(!!left && left.minFreq === 55 && left.maxFreq === 1500, `leaving the sung exercise hands the detector back with the whole range of a guitar (${hz(left)})`)
    noErrors(errors, 'octave-down')
    await context.close()
  },

  async flat(rig) {
    const { context, page, errors } = await openVoiceCheck(rig)
    const read = await singTake(rig, page, 'flat')
    check(read.verdict === 'counted', `sung 150 cents flat, the singer is heard and the run counts (${read.verdict})`)
    check(read.total > 0 && read.hits === 0, `sung 150 cents flat, no note is on the note (${read.hits} of ${read.total})`)
    check(/under the note/.test(read.tip ?? ''), `and the tip says which way to go ("${read.tip}")`)
    noErrors(errors, 'flat')
    await context.close()
  },

  async silence(rig) {
    const { context, page, errors } = await openVoiceCheck(rig)
    const read = await singTake(rig, page, 'silence')
    check(read.cardVerdict === 'unscored' && read.verdict === 'unscored', `nobody sings: nothing was scored, and the card says so (${read.verdict}, card ${read.cardVerdict})`)
    check(read.hits === 0, `nobody sings: no note counts (${read.hits} of ${read.total})`)
    check(/could not hear you sing/.test(read.card ?? '') && !/guitar/i.test(read.card ?? ''), `the card speaks to a singer ("${(read.card ?? '').slice(0, 120)}")`)
    // "Try again", and this time somebody sings. The four notes nobody sang must not be in this result:
    // not as misses, and not as the tip (what cost the most notes is what the tip is about).
    await tryAgain(page)
    const again = await singTake(rig, page, 'octave-down', null, 'after-silence')
    check(again.verdict === 'counted' && again.cardVerdict === null, `"Try again" after nobody sang, now sung in tune: the run counts (${again.verdict})`)
    check(cleanRoundOfItsOwn(rig, again), `and nothing of the silent run is in its result (${again.hits} of ${again.total}, accuracy ${again.accuracy})`)
    check(/octave lower/.test(again.tip ?? '') && !/could not hear/.test(again.tip ?? ''), `nor in its tip ("${again.tip}")`)
    noErrors(errors, 'silence')
    await context.close()
  },

  // A bare phone and nobody sings: all the microphone hears is the app's own click and starting notes.
  async 'own-track'(rig) {
    const { context, page, errors } = await openVoiceCheck(rig)
    const read = await singTake(rig, page, 'own-track')
    check(read.hits === 0, `guide off, the app's own starting notes come back through the microphone: they score nothing (${read.hits} of ${read.total})`)
    check(read.verdict === 'unscored', `and the run reads as not heard, not as the speaker being heard (${read.verdict})`)
    check(read.notice === null, `no notice blames the speaker (${read.notice})`)
    // The app stores its settings only when it changes one, and the one it changes by itself is "I use
    // headphones" (to off, when it takes a run for the speaker's). So it must have stored none here.
    const stored = await storedSettings(page)
    check(!('voiceHeadphones' in stored), `the app has not touched the headphones setting (stored: ${Object.keys(stored).join(', ')})`)
    noErrors(errors, 'own-track')
    await context.close()
  },

  // "I use headphones" is set but none are worn: the guide voice sings every note into the microphone.
  async guide(rig) {
    const { context, page, errors } = await openVoiceCheck(rig, { voiceHeadphones: true })
    await page.waitForFunction(() => document.querySelector('[data-testid="guide-toggle"]')?.getAttribute('aria-pressed') === 'true', null, { timeout: 5000 }).catch(() => {})
    check(await guideIsOn(page), 'headphones set: the guide voice switches on when its track arrives')
    const read = await singTake(rig, page, 'guide')
    check(read.verdict === 'bleed' && read.cardVerdict === 'bleed', `the guide heard through the microphone does not count (${read.verdict}, card ${read.cardVerdict})`)
    check(/guide/.test(read.notice ?? '') && /headphones/i.test(read.notice ?? ''), `the notice says what to do ("${read.notice}")`)
    // (Speaker mode is only ever offered when the count-in clicks were heard: see the take `speaker`.)
    check((await storedSettings(page)).voiceHeadphones === false, '"I use headphones" is set back to off')
    check(/own sound/.test(read.card ?? '') && /guide/.test(read.card ?? ''), `the card speaks of the guide ("${(read.card ?? '').slice(0, 120)}")`)
    // The card offers "Try again": with the guide still on, that try would be lost the same way.
    await page.waitForFunction(() => document.querySelector('[data-testid="guide-toggle"]')?.getAttribute('aria-pressed') === 'false', null, { timeout: 3000 }).catch(() => {})
    check(!(await guideIsOn(page)), 'and the guide voice is switched off for the next try')
    // That next try, as the card offers it: a bare phone now, the singer over the click and the starting
    // notes. Nothing of the lost run may hang on to it.
    await tryAgain(page)
    const again = await singTake(rig, page, 'octave-down', null, 'after-guide')
    check(again.verdict === 'counted' && again.cardVerdict === null, `"Try again" after that, with the guide off: singing in tune counts (${again.verdict})`)
    check(cleanRoundOfItsOwn(rig, again), `and is a clean round of its own (${again.hits} of ${again.total}, accuracy ${again.accuracy})`)
    check(again.notice === null, `the notice about the guide is gone (${again.notice})`)
    check(!(await guideIsOn(page)) && (await storedSettings(page)).voiceHeadphones === false, 'the guide and "I use headphones" stay off')
    noErrors(errors, 'guide')
    await context.close()
  },

  // Headphones on, the guide in them, only the singer in the microphone. Then the headphones come out.
  async 'in-tune'(rig) {
    const { context, page, errors } = await openVoiceCheck(rig, { voiceHeadphones: true })
    await page.waitForFunction(() => document.querySelector('[data-testid="guide-toggle"]')?.getAttribute('aria-pressed') === 'true', null, { timeout: 5000 }).catch(() => {})
    check(await guideIsOn(page), 'headphones set: the guide voice is on')
    let notice = null
    const read = await singTake(rig, page, 'in-tune', async () => {
      await songAt(page, 6)
      await page.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event('devicechange')))
      await page.waitForSelector('[data-testid="player-notice"]', { timeout: 3000 }).catch(() => {})
      notice = await noticeOf(page)
    })
    check(read.total > 0 && read.hits >= Math.ceil(read.total * 0.85), `sung in tune at pitch with the guide in the headphones is heard as on the note (${read.hits} of ${read.total})`)
    check(/headphones/i.test(notice ?? '') && /practice/.test(notice ?? ''), `headphones changed with the guide on: the notice says the run is practice now ("${notice}")`)
    check(read.verdict === 'partial' && read.cardVerdict === 'partial', `and the run is practice, not a result (${read.verdict}, card ${read.cardVerdict})`)
    check(/sung/.test(read.card ?? '') && /headphones/.test(read.card ?? ''), `the card says why, in a singer's words ("${(read.card ?? '').slice(0, 120)}")`)
    check((await storedSettings(page)).voiceHeadphones === true, 'the headphones setting stays as it was')
    // The headphones are back in. Sung again with the guide in them, and this time nothing changes on the
    // way: a singer who is not the speaker must get a result, and the run before must not make it practice.
    await tryAgain(page)
    check(await guideIsOn(page), '"Try again": the guide voice is still on')
    const again = await singTake(rig, page, 'in-tune', null, 'in-tune-again')
    check(again.verdict === 'counted' && again.cardVerdict === null, `sung again with the guide in the headphones and no change on the way: the run counts (${again.verdict})`)
    check(cleanRoundOfItsOwn(rig, again), `and it is a clean round of its own (${again.hits} of ${again.total}, accuracy ${again.accuracy})`)
    check(again.notice === null, `no notice is left over from the run before (${again.notice})`)
    check((await storedSettings(page)).voiceHeadphones === true && (await guideIsOn(page)), 'a singer with headphones on is not taken for the speaker: the setting and the guide stay on')
    noErrors(errors, 'in-tune')
    await context.close()
  },

  // A bare phone again. The singer stops the song in a rest (someone at the door) and carries on.
  async pause(rig) {
    const { context, page, errors } = await openVoiceCheck(rig)
    const read = await singTake(rig, page, 'octave-down', async () => {
      // After the first answer (it ends at 7 s), while the second note is being sung to the singer.
      await songAt(page, 8.3)
      await page.getByRole('button', { name: 'Pause', exact: true }).click()
      await page.waitForTimeout(1500)
      check(await page.evaluate(() => document.querySelector('audio').paused), 'the pause button stops the song')
      await page.getByRole('button', { name: 'Play', exact: true }).click()
    }, 'pause')
    check(read.verdict === 'counted', `paused in a rest and carried on: the run still counts (${read.verdict})`)
    check(read.total > 0 && read.hits >= Math.ceil(read.total * 0.85), `and every note is heard as on the note, before the pause and after (${read.hits} of ${read.total})`)
    check(read.notice === null, `no notice (${read.notice})`)
    noErrors(errors, 'pause')
    await context.close()
  },

  // A bare phone whose microphone hears the count-in clicks of its own speaker, as every phone without
  // headphones does. Nobody sings; what matters happens before the first note.
  async speaker(rig) {
    const { context, page, errors } = await openVoiceCheck(rig, {}, { speaker: true })
    await page.evaluate(() => window.__student.arm(null))
    // Guide off: the click and the starting notes are all the app plays, and they cannot score. Hearing them is how a bare phone works.
    await page.getByTestId('start').click()
    await songAt(page, 1)
    check((await noticeOf(page)) === null, `guide off: the app's own count-in clicks in the microphone are no reason for a notice (${await noticeOf(page)})`)
    await page.getByRole('button', { name: 'Restart', exact: true }).click()
    await page.waitForSelector('[data-testid="start"]', { timeout: 10000 })
    // Now the guide is switched on by hand, with no headphones: the same clicks mean the guide voice would be marking itself.
    await page.getByTestId('guide-toggle').click()
    check(await guideIsOn(page), 'the guide voice can be switched on by hand')
    await page.getByTestId('start').click()
    await page.waitForSelector('[data-testid="player-notice"]', { timeout: 15000 }).catch(() => {})
    const notice = await noticeOf(page)
    check(/hearing the speaker/.test(notice ?? '') && /will not count/.test(notice ?? '') && /headphones/i.test(notice ?? '') && /guide off/.test(notice ?? ''), `guide on: the clicks heard in the count-in stop the run from counting, and the notice says what to do ("${notice}")`)
    check((await page.getByTestId('speaker-mode').count()) === 0, 'and it does not offer speaker mode, which would take the voice out with the guide')
    await songAt(page, 1)
    check(await guideIsOn(page), 'the sound is not swapped under the run: the guide stays on while it plays')
    // Called off: the next start must not be lost the same way.
    await page.getByRole('button', { name: 'Restart', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('[data-testid="guide-toggle"]')?.getAttribute('aria-pressed') === 'false', null, { timeout: 3000 }).catch(() => {})
    check(!(await guideIsOn(page)), 'the run called off: the guide voice is switched off for the next start')
    noErrors(errors, 'speaker')
    await context.close()
  },

  // "I use headphones" is set, and the sound comes out of a wireless speaker that was never measured: it
  // is a quarter of a second late, and the sound-delay setting still says 60 ms. Nobody sings; the guide
  // sings every note into the microphone. By the setting the guide's notes are far too late to be the
  // app's own, and the count-in rule of the player (a click heard within 0.15 s) does not see the clicks.
  // What knows the speaker is that its clicks come back at one steady lag, however long.
  async 'late-speaker'(rig) {
    const { context, page, errors } = await openVoiceCheck(rig, { voiceHeadphones: true, latencyMs: 60 }, { speaker: { late: 0.25 } })
    await page.waitForFunction(() => document.querySelector('[data-testid="guide-toggle"]')?.getAttribute('aria-pressed') === 'true', null, { timeout: 5000 }).catch(() => {})
    check(await guideIsOn(page), 'headphones set, a late speaker in their place: the guide voice is on')
    let early = null
    const read = await singTake(rig, page, 'guide', async () => {
      await songAt(page, 6)
      early = await noticeOf(page)
    }, 'late-speaker')
    // What makes this take another one than `speaker`: the clicks came back too late for the player's
    // own count-in rule, so nothing is said at the count-in. A speaker model that lost its delay would
    // be told there, as any bare phone is, and the run would end as bleed without the late rule ever
    // being asked. (Should the player one day ask the steady-lag rule at the count-in as well, the
    // notice comes early, and this line has to ask for it instead.)
    check(early === null, `a speaker that late is not known by the count-in rule of the player: no notice in the middle of the run (${early ?? 'none'})`)
    check(read.verdict === 'bleed' && read.cardVerdict === 'bleed', `the guide heard through a speaker a quarter of a second late, with the delay setting at 60 ms, does not count (${read.verdict}, card ${read.cardVerdict}; ${read.hits} of ${read.total} notes)`)
    check(/guide|speaker/.test(read.notice ?? '') && /headphones/i.test(read.notice ?? ''), `the notice says what to do ("${read.notice}")`)
    check((await storedSettings(page)).voiceHeadphones === false, '"I use headphones" is set back to off')
    await page.waitForFunction(() => document.querySelector('[data-testid="guide-toggle"]')?.getAttribute('aria-pressed') === 'false', null, { timeout: 3000 }).catch(() => {})
    check(!(await guideIsOn(page)), 'and the guide voice is switched off for the next try')
    noErrors(errors, 'late-speaker')
    await context.close()
  },

  // The browser will not hand the microphone over. Somebody sings all the same.
  async 'no-microphone'(rig) {
    const { context, page, errors } = await openVoiceCheck(rig, {}, { microphone: false })
    let said = ''
    const read = await singTake(rig, page, 'in-tune', async () => {
      await songAt(page, 2)
      said = oneLine(await page.getByTestId('player-exercise').innerText())
    }, 'no-microphone')
    check(/Microphone: .*sing along without scoring/.test(said) && !/play along/.test(said), `no microphone: the player says so, to a singer ("${(said.match(/Microphone: [^.]*\.[^.]*\./) ?? [said.slice(0, 120)])[0]}")`)
    check(read.verdict === 'unscored' && read.cardVerdict === 'unscored', `and the run is not scored: no round of misses is made of it (${read.verdict}, card ${read.cardVerdict})`)
    check(read.hits === 0, `no note counts (${read.hits} of ${read.total})`)
    // The refusal itself is the only thing the browser may complain of.
    const other = errors.filter((e) => !/Permission denied|NotAllowedError/.test(e))
    noErrors(other, 'no-microphone')
    await context.close()
  },
}

/**
 * Where the guide switch stands before anything is sung. For a guitar it follows speaker mode (echo
 * cancellation); for singing it follows "I use headphones" and nothing else, so this device has speaker
 * mode on and no headphones: a switch that still went by the guitar's rule would be on.
 */
async function switches(rig) {
  const { context, page, errors } = await openVoiceCheck(rig, { echoCancellation: true })
  check(!(await guideIsOn(page)), 'speaker mode on, no headphones: the guide voice still starts off')
  await tapMicrophone(page, 'on')
  await tapMicrophone(page, 'off')
  check(await guideIsOn(page), 'microphone switched off by hand: the guide sings, there is nothing to score')
  await tapMicrophone(page, 'on')
  check(!(await guideIsOn(page)), 'microphone on again: the guide goes back off, speaker mode or not')
  noErrors(errors, 'switches')
  await context.close()
}

// ---------------------------------------------------------------------------------------------------
// Part 2: the walk. The singing side as a person meets it: the first screen of a new device, the first
// tap on "Singing", the set-up, the first lessons, a day's plan, a song from the library, the weekly
// check, progress and backup, and back to the guitar.
//
// Each part of the walk starts on a fresh device, so one part that fails does not take the next ones
// with it, and any part can be run alone (`ONLY=today`). A part that starts in the middle (a singer
// who is set up, beside a guitar learner) asks the hidden page /voice-check for that learner: the
// page writes them with the functions the screens call (`CheckSeeds` in
// src/features/dev/VoiceCheckPage.tsx). Everything the walk is about is done by tapping.
//
// From the part `guitar` on, every part's device has a guitar learner on it first, and every part ends
// by reading the guitar's rows again, its songs among them: whatever was sung, they have to be as they
// were. The last part then changes one guitar row by hand, to show that the comparison says so when a
// row did change. The part before them, `first-screen`, is about devices that have no guitar learner:
// it ends by showing that none was written.
// ---------------------------------------------------------------------------------------------------

/**
 * The tables that hold what a learner did, and how a row of each is known to be a singer's
 * (docs/SINGING.md §2, "Scoping, table by table"). Every other row is the guitar's.
 */
const SUNG_ROW = {
  profile: (row) => row.id === 2,
  sessions: (row) => row.instrument === 'voice' || (row.instrument === undefined && String(row.plan?.blocks?.[0]?.id ?? '').startsWith('voice-')),
  skillStates: (row) => String(row.skillId).startsWith('voice.'),
  lessons: (row) => /^v\d\d-/.test(String(row.id)),
  attempts: (row) => row.instrument === 'voice',
  tests: (row) => row.instrument === 'voice',
  songItems: (row) => row.instrument === 'voice',
  milestones: (row) => row.instrument === 'voice',
}

/** A value with the keys of every object in it in order, so two rows that hold the same compare equal however they were written. */
function inOrder(value) {
  if (Array.isArray(value)) return value.map(inOrder)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, inOrder(value[key])]))
  return value
}
const same = (a, b) => JSON.stringify(inOrder(a)) === JSON.stringify(inOrder(b))

/**
 * Everything the device has stored of a learner, in one read: the guitar's rows and the singer's, table
 * by table, and the songs (without their sound: a stored guitar song carries megabytes of it).
 * All empty when the app never made its database.
 */
async function deviceRows(page) {
  const tables = await page.evaluate(async (names) => {
    const out = Object.fromEntries([...names, 'songs'].map((name) => [name, []]))
    if (!(await indexedDB.databases()).some((d) => d.name === 'guitar-trainer')) return out
    const req = indexedDB.open('guitar-trainer')
    const db = await new Promise((res, rej) => {
      req.onsuccess = () => res(req.result)
      req.onerror = () => rej(req.error)
    })
    const all = (name) =>
      new Promise((res, rej) => {
        if (!db.objectStoreNames.contains(name)) return res([])
        const r = db.transaction(name).objectStore(name).getAll()
        r.onsuccess = () => res(r.result)
        r.onerror = () => rej(r.error)
      })
    for (const name of names) out[name] = await all(name)
    out.songs = (await all('songs')).map((s) => ({ id: s.id, title: s.title, builtinId: s.builtinId, instrument: s.instrument, playCount: s.playCount, lastLevel: s.lastLevel, bestScores: s.bestScores }))
    db.close()
    return out
  }, Object.keys(SUNG_ROW))
  const guitar = {}
  const singing = {}
  for (const [name, sung] of Object.entries(SUNG_ROW)) {
    guitar[name] = tables[name].filter((row) => !sung(row))
    singing[name] = tables[name].filter(sung)
  }
  // The guitar's songs are the guitar's rows too: their best runs and play counts live on the song row,
  // and several of the songs to sing share their title with one of the guitar's (Ode to Joy, Jingle Bells).
  guitar.songs = tables.songs.filter((song) => song.instrument !== 'voice')
  return { guitar, singing, songs: tables.songs }
}

/**
 * The rows once the app has stored what it stores a moment after showing a result: the card of a lesson
 * round, of a lesson's song and of a song from the library are up before the run is written. Gives the
 * rows back when `ready` holds, or as they are when the wait runs out; the check that follows then says
 * what is missing.
 */
async function rowsOnce(page, ready, timeout = 10000) {
  const until = Date.now() + timeout
  for (;;) {
    const rows = await deviceRows(page)
    if (ready(rows) || Date.now() > until) return rows
    await page.waitForTimeout(100)
  }
}

/**
 * The time the app is given to store a run, before a check that says it stored none. Read at once, the
 * rows are as they were whether the app is about to write or not (see `rowsOnce`: it writes after the
 * card is up), and "nothing was stored" would pass on an app that stores every run.
 */
const timeToStore = (page) => page.waitForTimeout(1000)

/** "1 profile, 10 lessons, 1 sessions": how many rows one side holds, tables without any left out. */
const countsOf = (side) =>
  Object.entries(side)
    .filter(([, rows]) => rows.length > 0)
    .map(([name, rows]) => `${rows.length} ${name}`)
    .join(', ') || 'nothing'

/** The tables in which two readings of one side differ. */
const changedTables = (before, after) => Object.keys(before).filter((name) => !same(before[name], after[name]))

/** The guitar's rows are what they were when the part began (`device.guitar`), whatever was sung since. */
async function guitarAsItWas(device, when) {
  const now = (await deviceRows(device.page)).guitar
  const changed = changedTables(device.guitar, now)
  check(changed.length === 0, `${when}: every guitar row is as it was (${countsOf(now)})${changed.length ? `; changed: ${changed.join(', ')}` : ''}`)
}

/** What the Coach makes of a stored run: a note right on the note counts in full, one that is only just inside its band for four fifths. */
const coachAccuracy = (run) => (run.total > 0 ? (run.perfects + 0.8 * run.goods) / run.total : 0)

/**
 * Whether a stored round is the round a take was sung for (`sungFor` in the fixture writer): the skill,
 * the pace, the length, the step, the day's variation and the singer's notes decide every note of it.
 */
function builtAs(attempt) {
  const p = attempt.params ?? {}
  return { skillId: attempt.skillId, tempo: p.tempo, bars: p.bars, step: typeof p.step === 'number' ? p.step : null, seed: typeof p.seed === 'number' ? p.seed : 0, low: p.low, high: p.high, easy: p.easy }
}
function sungAs(take) {
  const { generatorId: _generator, ...decides } = take.sungFor
  return decides
}

/**
 * What every stored round of a sung exercise has to be: stamped as sung, and the exercise the take was
 * made for. A round the app built otherwise (another step, other notes) is said to be that, and is not
 * mistaken for a round that was heard badly.
 */
function checkRound(attempt, take, label, { placed = true } = {}) {
  check(!!attempt && attempt.instrument === 'voice', `${label}: the round is stored, as a sung one (${attempt ? `stamp: ${attempt.instrument ?? 'none'}` : 'nothing stored'})`)
  if (!attempt) return false
  // A task of a check is stored as it was asked for, before it was placed in the singer's notes
  // (`placed` false): what it stores of itself is compared, and the notes are left out.
  const { low: _low, high: _high, easy: _easy, ...asked } = sungAs(take)
  const built = builtAs(attempt)
  const fits = placed ? same(built, sungAs(take)) : same({ ...built, low: undefined, high: undefined, easy: undefined }, { ...asked, low: undefined, high: undefined, easy: undefined })
  check(fits, `${label}: the app built the round the take was sung for${fits ? '' : ` (built ${JSON.stringify(built)}, sung for ${JSON.stringify(sungAs(take))})`}`)
  return fits
}

const newest = (rows) => rows.reduce((last, row) => (!last || row.id > last.id ? row : last), null)
const heardLine = (text) => (text ?? '').match(/(\d+)\s+of\s+(\d+)\s+notes?/i)
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `singer-walk-${name}${SUFFIX}.png`) })
const on = (page, id, timeout = 20000) => page.waitForSelector(`[data-testid="${id}"]`, { timeout })
const off = (page, id, timeout = 10000) => page.waitForSelector(`[data-testid="${id}"]`, { state: 'detached', timeout })
const tap = (page, id) => page.getByTestId(id).first().click()
const there = async (page, id) => (await page.getByTestId(id).count()) > 0
/** The date the app calls today, on the page's own clock. */
const dateOn = (page) =>
  page.evaluate(() => {
    const d = new Date()
    const two = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
  })

/**
 * A fresh device for one part of the walk, on the hidden page, with a guitar learner seeded on it and,
 * when `singer` is given, a singer who has been through the set-up (see `SingerSeed` on the page for
 * what can be asked). `device.guitar` is the guitar's rows as they are now; `device.go(route)` goes on
 * to a page of the app without loading it afresh.
 */
async function walkDevice(rig, { singer = null, settings = {} } = {}) {
  const device = await openDevice(rig, '/voice-check', { settings })
  const { page } = device
  await page.waitForFunction(() => !!window.__voiceCheck, null, { timeout: 20000 }).catch(() => {
    throw new Error('the hidden page offers no seeded learners: the app was built from older code than this script')
  })
  await page.evaluate(() => window.__voiceCheck.guitarist())
  if (singer) await page.evaluate((answers) => window.__voiceCheck.singer(answers), singer)
  device.guitar = (await deviceRows(page)).guitar
  device.go = (route) => page.goto(`${rig.base}/#${route}`)
  return device
}

/** Has the microphone sing a take in step with the song, and taps what starts the run. */
async function singWith(rig, page, file, start = 'start') {
  await page.evaluate((url) => window.__student.arm(url), fixtureUrl(rig.base, file))
  await tap(page, start)
}

/** Reads the cards of a lesson through to the step after them. */
async function readCards(page) {
  await on(page, 'lesson-learn')
  for (let i = 0; i < 8 && (await there(page, 'lesson-learn')); i++) {
    await tap(page, 'lesson-next')
    await page.waitForTimeout(100)
  }
}

/** The finish of a lesson: the screen says it is done, and the row of the lesson says so too. */
async function lessonDone(page, lessonId, label) {
  await on(page, 'lesson-done')
  // The button to the next lesson is held back until the finish has been stored.
  await page.waitForFunction(() => document.querySelector('[data-testid="next-lesson"], [data-testid="graduate"]')?.disabled === false, null, { timeout: 10000 }).catch(() => {})
  const row = (await storedRows(page, 'lessons')).find((l) => l.id === lessonId)
  check(row?.status === 'done', `${label}: finished on the screen and in its stored row (${row?.status ?? 'no row'})`)
}

/** Taps "Singing" on the guitar's Today and waits for the singing set-up to open. */
async function tapSinging(device) {
  const { page } = device
  await device.go('/')
  await page.waitForSelector('[data-testid="today-page"][data-instrument="guitar"]', { timeout: 20000 })
  await tap(page, 'instrument-voice')
  await page.waitForSelector('[data-testid="start-here"][data-instrument="voice"]', { timeout: 15000 })
}

/**
 * The end of the singing set-up, from the range step's result on: a song to aim for, the summary, and
 * "Start lesson 1". Then what it stored: the answers on the singing profile, the ten lessons, the songs
 * to sing, the switch on "Singing", and no headphones.
 */
async function finishSetUp(device, label, expected) {
  const { page } = device
  // The song step: the first of the songs on offer.
  const song = page.locator('[data-testid^="start-song-"]').first()
  await song.waitFor({ timeout: 10000 })
  const goal = (await song.getAttribute('data-testid')).slice('start-song-'.length)
  await song.click()
  await tap(page, 'start-next')
  await on(page, 'start-summary')
  const summary = oneLine(await page.getByTestId('start-summary').innerText())
  check(summary.includes(`easy notes ${expected.names}`) && /10 min a day/.test(summary), `${label}: the last screen sums up the answers, the easy notes by name ("${summary}")`)
  await tap(page, 'start-finish')
  await page.waitForSelector('[data-testid="today-page"][data-instrument="voice"]', { timeout: 30000 })
  await on(page, 'first-steps-card')
  const home = oneLine(await page.getByTestId('today-page').innerText())
  check(/1\. /.test(await textOf(page, 'first-steps-card')) && (await there(page, 'voice-care')) && !(await there(page, 'setup-card')), `${label}: Today is the course home of a singer, lesson 1 first, with the line about stopping ("${home.slice(0, 90)}…")`)
  check(!/tune up|metronome/i.test(home), `${label}: the course home offers a singer no tuner and no metronome`)

  const rows = await deviceRows(page)
  const singer = rows.singing.profile[0]
  check(!!singer && singer.experience === 'new' && singer.dailyMinutes === 10 && singer.goalSongId === goal && !!singer.placementDoneAt && !!singer.firstStepsStartedAt && !singer.firstStepsDoneAt, `${label}: the answers are on the singing profile (${singer ? `${singer.experience}, ${singer.dailyMinutes} min, goal ${singer.goalSongId}` : 'no profile'})`)
  const range = singer?.voice?.range
  check(!!range && expected.fits(range), `${label}: the easy notes are stored with the profile (${range ? `${range.low} to ${range.high}, easy ${range.easy}, ${range.source}` : 'none'})`)
  const lessons = rows.singing.lessons
  check(lessons.length === 10 && lessons.filter((l) => l.status === 'available').length === 1 && lessons.find((l) => l.status === 'available')?.id.startsWith('v01'), `${label}: the ten singing lessons are stored, the first one open (${lessons.length} rows)`)
  const songs = rows.songs.filter((s) => s.instrument === 'voice')
  check(songs.length >= 10 && songs.every((s) => String(s.builtinId).startsWith('sing-')), `${label}: the songs to sing are in the library (${songs.length})`)
  const settings = await storedSettings(page)
  check(settings.instrument === 'voice' && settings.voiceHeadphones === false, `${label}: the app is switched to singing, and "I use headphones" is off as answered (${settings.instrument}, ${settings.voiceHeadphones})`)
  check(countsOf({ ...rows.singing, profile: [], lessons: [] }) === 'nothing', `${label}: nothing else is written for the singer yet (${countsOf({ ...rows.singing, profile: [], lessons: [] })})`)
  await guitarAsItWas(device, label)
}

/**
 * Whether one side of a device holds nothing a learner would have: no answers of the set-up, no easy
 * notes, no lessons, plan, runs or skills. Looking at a set-up may make the empty row a profile starts
 * as (it is made the first time anything loads it); that row alone is nobody.
 */
function nobodyOn(side) {
  const row = side.profile[0]
  const blank = !row || (row.experience === undefined && row.placementDoneAt === undefined && row.voice?.range === undefined)
  const rest = countsOf({ ...side, profile: [] })
  return { ok: blank && side.profile.length <= 1 && rest === 'nothing', said: `${row ? 'an empty profile row' : 'no profile'}; ${rest} else` }
}

/**
 * A brand-new device, without the preview key: what a person has who opens the app for the first time.
 * It opens on the guitar set-up, which stands outside the shell and has no switch, so its first screen
 * has one line for a person who came to sing.
 */
async function firstScreenOfANewDevice(rig) {
  const { context, page, errors } = await openDevice(rig, '/', { voice: false })
  await page.waitForSelector('[data-testid="start-here"][data-instrument="guitar"]', { timeout: 20000 })
  const line = await textOf(page, 'start-to-singing')
  check(line === 'I am here to sing', `a new device opens on the guitar set-up, and its first screen has one line for a person who came to sing ("${line}")`)
  await tap(page, 'start-to-singing')
  await page.waitForSelector('[data-testid="start-here"][data-instrument="voice"]', { timeout: 15000 })
  const first = oneLine(await page.getByTestId('start-here').innerText())
  check(/sung before/i.test(first) && !/guitar before/i.test(first), `one tap on it opens the singing set-up ("${first.slice(0, 70)}…")`)
  await timeToStore(page)
  const rows = await deviceRows(page)
  const singer = nobodyOn(rows.singing)
  check(countsOf(rows.guitar) === 'nothing' && singer.ok && rows.songs.length === 0, `and nothing is stored on the way, for either side: no answers, no easy notes, no lessons, no songs (guitar: ${countsOf(rows.guitar)}; singing: ${singer.said}; ${rows.songs.length} songs)`)
  const settings = await storedSettings(page)
  check(settings.instrument === 'voice', `the tap sets the switch, as a tap on "Singing" does (${settings.instrument})`)
  noErrors(errors, 'first-screen, a new device')
  await context.close()
}

/**
 * A device that only sings: a singer who is set up, and no guitar learner. A tap on "Guitar" opens the
 * guitar set-up there, and the same line is the way back.
 */
async function backFromTheGuitarSetUp(rig) {
  const { context, page, errors } = await openDevice(rig, '/voice-check')
  await page.waitForFunction(() => !!window.__voiceCheck, null, { timeout: 20000 }).catch(() => {
    throw new Error('the hidden page offers no seeded learners: the app was built from older code than this script')
  })
  await page.evaluate(() => window.__voiceCheck.singer({}))
  const seeded = await deviceRows(page)
  // A seed is for an empty side. Asked again on the device that now has the singer, it refuses and writes nothing.
  const asked = await page.evaluate(() =>
    window.__voiceCheck.singer({ experience: 'played' }).then(
      () => 'written',
      () => 'refused',
    ),
  )
  check(asked === 'refused' && same(seeded, await deviceRows(page)), `the seeded singer is only written where there is none: asked again, the seed refuses and every row is as it was (${asked})`)
  await page.goto(`${rig.base}/#/`)
  await page.waitForSelector('[data-testid="today-page"][data-instrument="voice"]', { timeout: 20000 })
  await on(page, 'first-steps-card')
  const before = await deviceRows(page)
  check(before.singing.profile.length === 1 && before.singing.lessons.length === 10 && countsOf(before.guitar) === 'nothing', `a device that only sings: a singer who is set up, and no guitar row (singing: ${countsOf(before.singing)}; guitar: ${countsOf(before.guitar)})`)
  // The tap that used to strand them: there is no guitar learner, so the guitar set-up opens, and it has no switch.
  await tap(page, 'instrument-guitar')
  await page.waitForSelector('[data-testid="start-here"][data-instrument="guitar"]', { timeout: 15000 })
  // The line is worded from the singing profile, which is read a moment after the screen is up.
  await page.waitForFunction(() => document.querySelector('[data-testid="start-to-singing"]')?.textContent === 'Not now, back to singing', null, { timeout: 5000 }).catch(() => {})
  const back = await textOf(page, 'start-to-singing')
  check(back === 'Not now, back to singing', `tapping "Guitar" there opens the guitar set-up, whose first screen says the way back ("${back}")`)
  await shot(page, 'first-screen-back')
  await tap(page, 'start-to-singing')
  const home = await page.waitForSelector('[data-testid="today-page"][data-instrument="voice"]', { timeout: 15000 }).then(
    () => true,
    () => false,
  )
  check(home && !(await there(page, 'start-here')), 'one tap on it leads back to the singer’s day, not to a set-up')
  await timeToStore(page)
  const after = await deviceRows(page)
  const changed = [...changedTables(before.singing, after.singing), ...(same(before.songs, after.songs) ? [] : ['songs'])]
  check(countsOf(after.guitar) === 'nothing' && changed.length === 0, `and the look at the guitar set-up wrote nothing: no guitar row, and every row of the singer as it was (guitar: ${countsOf(after.guitar)}${changed.length ? `; changed: ${changed.join(', ')}` : ''})`)
  const settings = await storedSettings(page)
  check(settings.instrument === 'voice', `the switch is back on "Singing" (${settings.instrument})`)
  noErrors(errors, 'first-screen, a device that only sings')
  await context.close()
}

const WALK = {
  // 0. The first screen, before anybody is set up: the one line that leads a new person to singing, and
  // a singer back from the guitar set-up.
  async 'first-screen'(rig) {
    await firstScreenOfANewDevice(rig)
    await backFromTheGuitarSetUp(rig)
  },

  // 1. Guitar first. A learner sets up the guitar the short way, leaves the course and gets a plan.
  // Then the first tap on "Singing", and straight back again.
  async guitar(rig) {
    const { context, page, errors } = await openDevice(rig, '/start')
    await on(page, 'start-here')
    check((await page.getByTestId('start-here').getAttribute('data-instrument')) === 'guitar', 'guitar first: with the singing side there for everyone, the set-up that opens is still the guitar’s')
    await tap(page, 'start-experience-new')
    // The short way, as the virtual student goes: every question left as it stands, no microphone, no tuning.
    for (let i = 0; i < 8 && !(await there(page, 'start-mic-allow')); i++) {
      await tap(page, 'start-next')
      await page.waitForTimeout(150)
    }
    await page.getByRole('button', { name: /continue without the microphone/i }).click()
    await page.getByRole('button', { name: /skip tuning/i }).click()
    await on(page, 'start-finish')
    await tap(page, 'start-finish')
    await on(page, 'first-steps-card', 30000)
    // Out of the course and past the first check, so that the Coach plans the day: a guitar session is stored.
    await tap(page, 'skip-course')
    await tap(page, 'skip-course-confirm')
    await page.locator('[data-testid="setup-card"], [data-testid="plan-block"]').first().waitFor({ timeout: 30000 })
    if (await there(page, 'setup-skip')) await tap(page, 'setup-skip')
    await on(page, 'plan-block', 30000)
    const date = await dateOn(page)
    const before = await deviceRows(page)
    const session = before.guitar.sessions[0]
    check(before.guitar.profile.length === 1 && before.guitar.lessons.length === 10 && before.guitar.sessions.length === 1 && session?.date === date && session?.instrument === 'guitar', `guitar first: the guitar learner is stored, with today’s plan stamped for the guitar (${countsOf(before.guitar)})`)
    check(countsOf(before.singing) === 'nothing' && before.songs.every((s) => s.instrument !== 'voice'), `guitar first: nothing of a singer is stored (${countsOf(before.singing)})`)

    // The switch is drawn by whether the singing side is on, so its being here is read, not assumed.
    check((await there(page, 'instrument-switch')) && (await page.getByTestId('instrument-guitar').getAttribute('aria-pressed')) === 'true', 'the switch "Guitar | Singing" is on Today, on "Guitar"')
    await tap(page, 'instrument-voice')
    await page.waitForSelector('[data-testid="start-here"][data-instrument="voice"]', { timeout: 15000 })
    const first = oneLine(await page.getByTestId('start-here').innerText())
    check(/sung before/i.test(first) && !/guitar before/i.test(first), `tapping "Singing" opens the singing set-up ("${first.slice(0, 70)}…")`)
    check((await there(page, 'start-back-to-guitar')) && !(await there(page, 'start-skip')), 'its first screen offers "Not now, back to guitar", and no "Skip setup"')
    await tap(page, 'start-back-to-guitar')
    await page.waitForSelector('[data-testid="today-page"][data-instrument="guitar"]', { timeout: 15000 })
    await on(page, 'plan-block')
    const after = await deviceRows(page)
    const settings = await storedSettings(page)
    check(settings.instrument === 'guitar', `"Not now, back to guitar" puts the switch back (${settings.instrument})`)
    const changed = changedTables(before.guitar, after.guitar)
    check(changed.length === 0, `and leaves every guitar row as it was (${countsOf(after.guitar)})${changed.length ? `; changed: ${changed.join(', ')}` : ''}`)
    // Looking at the set-up may make the empty row a singing profile starts as (it is made the first time
    // anything reads it). What matters is that nothing a singer would have is written: no answers, no
    // easy notes, no lessons, no songs.
    const row = after.singing.profile[0]
    const blank = !row || (row.experience === undefined && row.placementDoneAt === undefined && row.voice?.range === undefined)
    const rest = countsOf({ ...after.singing, profile: [] })
    check(blank && rest === 'nothing' && after.songs.every((s) => s.instrument !== 'voice'), `and writes nothing a singer would have: no answers, no easy notes, no lessons, no songs (${row ? 'an empty singing profile row' : 'no singing profile'}; ${rest} else)`)
    noErrors(errors, 'guitar')
    await context.close()
  },

  // 2a. The set-up with the range measured: a hum, two slides down, two slides up, as the range finder asks.
  async 'set-up-measured'(rig) {
    const device = await walkDevice(rig)
    const { context, page, errors } = device
    const finder = rig.fixtures.walk.finder
    await tapSinging(device)
    await tap(page, 'start-experience-new')
    await tap(page, 'start-next')
    await tap(page, 'start-minutes-10')
    await tap(page, 'start-next')
    // The phone step: no headphones, the microphone check with a hum, and the sound sync passed by.
    await on(page, 'start-headphones-no')
    await tap(page, 'start-headphones-no')
    check(/click and a starting note/.test((await textOf(page, 'start-headphones-line')) ?? ''), `"No" to headphones: the set-up says what the singer will sing to ("${await textOf(page, 'start-headphones-line')}")`)
    await page.evaluate((url) => window.__student.noodle(url), fixtureUrl(rig.base, finder.hum.file))
    await tap(page, 'start-mic-allow')
    const heard = await on(page, 'start-mic-ok', 15000).then(
      () => true,
      () => false,
    )
    check(heard, 'the microphone check hears a hum')
    await page.evaluate(() => window.__student.rest())
    const offered = await there(page, 'start-sync-open')
    log(`     the sound sync is ${offered ? 'offered on this device, and passed by ("You can skip this")' : 'not offered on this device'}`)
    await tap(page, 'start-next')

    // The range finder: five steps, each sung when it opens. Nobody taps while they sing.
    await page.waitForSelector('[data-testid="range-finder"][data-stage="intro"]', { timeout: 15000 })
    for (const name of ['hum', 'down', 'up']) await page.evaluate((url) => window.__student.load(url), fixtureUrl(rig.base, finder[name].file))
    // The room first: what the microphone hears before "Start" is the level a voice then has to rise above.
    await page.waitForTimeout(800)
    await tap(page, 'range-start')
    let again = 0
    for (let step = 0; step < finder.steps.length; step++) {
      await page.waitForSelector(`[data-testid="range-finder"][data-stage="listen"][data-step="${step}"]`, { timeout: 15000 })
      await on(page, 'range-status')
      // A breath between two steps, as a singer takes one.
      await page.waitForTimeout(300)
      await page.evaluate((url) => window.__student.sing(url), fixtureUrl(rig.base, finder[finder.steps[step]].file))
      // The step ends by itself a second after the voice has stopped.
      await page.waitForFunction((s) => {
        const el = document.querySelector('[data-testid="range-finder"]')
        return !el || el.dataset.stage !== 'listen' || Number(el.dataset.step) !== s
      }, step, { timeout: 20000 })
      if ((await page.getByTestId('range-finder').getAttribute('data-stage')) === 'unheard' && again < 2) {
        // Not heard clearly: the screen offers to sing the step once more, and so does the singer.
        again++
        log(`     step ${step + 1} (${finder.steps[step]}) was not heard clearly: "${await textOf(page, 'range-unheard')}"; sung again`)
        await tap(page, 'range-again')
        step--
      }
    }
    await page.waitForSelector('[data-testid="range-finder"][data-stage="result"]', { timeout: 10000 }).catch(() => {})
    const stage = await page.getByTestId('range-finder').getAttribute('data-stage')
    check(stage === 'result' && again === 0, `the range finder hears the hum and all four slides, each when its step opens (it ends on "${stage}"${again ? `, ${again} step(s) sung twice` : ''})`)
    await on(page, 'easy-notes')
    const shown = { low: Number(await page.getByTestId('easy-notes').getAttribute('data-low')), high: Number(await page.getByTestId('easy-notes').getAttribute('data-high')), source: await page.getByTestId('easy-notes').getAttribute('data-source') }
    const names = await textOf(page, 'easy-notes-names')
    log(`     easy notes on the screen: ${names} (${shown.low} to ${shown.high}, ${shown.source}); the take was heard as ${finder.names} when it was made`)
    await shot(page, 'set-up-range')
    const near = (range) => Math.abs(range.low - finder.range.low) <= 1 && Math.abs(range.high - finder.range.high) <= 1
    check(shown.source === 'measured' && near(shown), `the easy notes are measured, and within a semitone of what the slides hold (${shown.low} to ${shown.high}; ${finder.range.low} to ${finder.range.high} expected)`)
    check(/exercises and songs/.test((await textOf(page, 'range-result-line')) ?? ''), `the result says what the notes are for ("${await textOf(page, 'range-result-line')}")`)
    // The finder stores its result the moment it has one, before "Done" is tapped.
    const stored = (await deviceRows(page)).singing.profile[0]?.voice?.range
    check(!!stored && stored.low === shown.low && stored.high === shown.high && stored.source === 'measured' && stored.easy === finder.range.easy, `and they are stored at once, with the note that was hummed as the easy one (${stored ? `${stored.low} to ${stored.high}, easy ${stored.easy}` : 'nothing stored'})`)
    await tap(page, 'range-done')
    await finishSetUp(device, 'set-up, range measured', { names, fits: (range) => range.source === 'measured' && range.low === shown.low && range.high === shown.high })
    noErrors(errors, 'set-up-measured')
    await context.close()
  },

  // 2b. The set-up without the microphone: the range finder skipped, "Lower voice" picked. Then the course home.
  async 'set-up'(rig) {
    const device = await walkDevice(rig)
    const { context, page, errors } = device
    const range = rig.fixtures.walk.range
    // The hidden page is also the one the owner opens on a real phone. Its seeds are for an empty side:
    // asked again on this device, which has its guitar learner, the seed refuses and writes nothing.
    const asked = await page.evaluate(() =>
      window.__voiceCheck.guitarist().then(
        () => 'written',
        () => 'refused',
      ),
    )
    const unseeded = changedTables(device.guitar, (await deviceRows(page)).guitar)
    check(asked === 'refused' && unseeded.length === 0, `the seeded guitar learner is only written where there is none: asked again, the seed refuses and every guitar row is as it was (${asked}${unseeded.length ? `; changed: ${unseeded.join(', ')}` : ''})`)
    await tapSinging(device)
    check(!(await page.getByTestId('start-next').isEnabled()), 'the singing set-up waits for an answer to "Have you sung before?"')
    await tap(page, 'start-experience-new')
    await tap(page, 'start-next')
    check(!(await there(page, 'start-back-to-guitar')), '"Not now, back to guitar" is on the first screen only')
    await tap(page, 'start-minutes-10')
    await tap(page, 'start-next')
    await on(page, 'start-headphones-no')
    await tap(page, 'start-headphones-no')
    // A line of text to the eye; to a finger it has to be as high as a button (it was 24 px).
    const without = page.getByRole('button', { name: /continue without the microphone/i })
    const reach = (await without.boundingBox())?.height ?? 0
    check(reach >= 44, `"Continue without the microphone" is high enough for a finger (${Math.round(reach)} px, 44 at least)`)
    await without.click()
    // The range step has no "Continue": the only ways on are the finder's own, and both leave easy notes.
    await on(page, 'range-finder')
    check(!(await there(page, 'start-next')), 'the range step cannot be passed without easy notes: there is no "Continue" beside the range finder')
    await tap(page, 'range-skip')
    await page.waitForSelector('[data-testid="range-finder"][data-stage="choose"]', { timeout: 10000 })
    check(!(await page.getByTestId('range-use').isEnabled()), 'skipping the range finder leads to two starting points, and one of them has to be picked')
    await tap(page, 'range-choose-lower')
    await tap(page, 'range-use')
    await on(page, 'easy-notes')
    const shown = { low: Number(await page.getByTestId('easy-notes').getAttribute('data-low')), high: Number(await page.getByTestId('easy-notes').getAttribute('data-high')), source: await page.getByTestId('easy-notes').getAttribute('data-source') }
    const names = await textOf(page, 'easy-notes-names')
    check(shown.low === range.low && shown.high === range.high && shown.source === 'default' && names === rig.fixtures.walk.rangeNames, `"Lower voice" gives the lower starting notes, by their names, marked as picked and not measured (${names}: ${shown.low} to ${shown.high}, ${shown.source})`)
    check(/starting notes/.test((await textOf(page, 'range-result-line')) ?? ''), `and says so ("${await textOf(page, 'range-result-line')}")`)
    await tap(page, 'range-done')
    await finishSetUp(device, 'set-up, "Lower voice"', { names, fits: (stored) => stored.source === 'default' && stored.low === range.low && stored.high === range.high && stored.easy === range.easy })
    await shot(page, 'course-home')
    noErrors(errors, 'set-up')
    await context.close()
  },

  // 3. The first three lessons: the cards and the range tool, "Meet the note", then the first practice
  // round (in tune, flat, nobody) and the first song.
  async lessons(rig) {
    const walk = rig.fixtures.walk
    const device = await walkDevice(rig, { singer: {} })
    const { context, page, errors } = device
    await device.go('/')
    await on(page, 'first-steps-card')
    await tap(page, 'first-steps-start')

    // Lesson 1: three cards, then the singer's easy notes. The set-up left some, so the step shows them
    // and does not send a beginner through the range finder a second time; the finder is one tap away,
    // and "Not now" in it leads back to the notes.
    const notesBefore = (await deviceRows(page)).singing.profile[0]?.voice?.range
    await readCards(page)
    await page.waitForSelector('[data-testid="lesson-tool"][data-tool="range"]', { timeout: 15000 })
    await on(page, 'lesson-easy-notes')
    const shownNotes = await textOf(page, 'easy-notes-names')
    check(shownNotes === walk.rangeNames && !(await there(page, 'range-finder')), `lesson 1: after the cards come the singer’s easy notes by name, not the range finder again ("${shownNotes}", ${walk.rangeNames} stored)`)
    await tap(page, 'lesson-notes-again')
    await page.waitForSelector('[data-testid="range-finder"][data-stage="intro"]', { timeout: 10000 })
    check((await there(page, 'range-not-now')) && (await there(page, 'range-start')), 'lesson 1: "Find them again" opens the range finder, and a singer who has easy notes may leave it ("Not now")')
    await tap(page, 'range-not-now')
    await on(page, 'lesson-easy-notes')
    await tap(page, 'lesson-notes-keep')
    await lessonDone(page, 'v01-voice', 'lesson 1')
    const kept = (await deviceRows(page)).singing.profile[0]?.voice?.range
    check(!!kept && same(kept, notesBefore) && kept.low === walk.range.low && kept.high === walk.range.high && kept.source === 'default', `lesson 1: "Keep these" leaves the easy notes exactly as the set-up stored them (${kept ? `${kept.low} to ${kept.high}, ${kept.source}` : 'none'})`)
    await tap(page, 'next-lesson')

    // Lesson 2: three cards, then "Meet the note": the app sings a note, and the singer slides onto it and holds it.
    await readCards(page)
    await page.waitForSelector('[data-testid="lesson-tool"][data-tool="match"]', { timeout: 15000 })
    for (const take of walk.meet.takes) await page.evaluate((url) => window.__student.load(url), fixtureUrl(rig.base, take.file))
    // The way past the tool is a line of text under the start button; to a finger it has to be as high as a button (it was 24 px).
    const past = (await page.getByTestId('match-skip').boundingBox())?.height ?? 0
    check(past >= 44, `lesson 2: "Skip this for now" is high enough for a finger (${Math.round(past)} px, 44 at least)`)
    await tap(page, 'match-start')
    const found = []
    for (const [i, take] of walk.meet.takes.entries()) {
      // The singer's turn opens once the app's own note has ended.
      await page.waitForSelector(`[data-testid="note-match"][data-phase="sing"][data-note="${i}"]`, { timeout: 15000 })
      await page.evaluate((url) => window.__student.sing(url), fixtureUrl(rig.base, take.file))
      const met = await page.waitForSelector('[data-testid="match-line"][data-status="found"]', { timeout: 10000 }).then(
        () => true,
        () => false,
      )
      found.push(met)
      if (i === 0) await shot(page, 'meet-the-note')
      log(`     note ${i + 1}: "${await textOf(page, 'match-line')}"`)
      // A note that was not found is "not yet": the singer goes on, as the screen offers.
      if (!met) await tap(page, 'match-next')
      // Found, the next note comes by itself: wait until this one has left the screen.
      else await page.waitForFunction((n) => document.querySelector('[data-testid="note-match"]')?.getAttribute('data-phase') !== 'sing' || Number(document.querySelector('[data-testid="note-match"]')?.getAttribute('data-note')) !== n, i, { timeout: 10000 })
    }
    check(found.every(Boolean), `lesson 2, "Meet the note": each of the three notes is found by sliding onto it and holding it (${found.map((f) => (f ? 'found' : 'not yet')).join(', ')})`)
    await page.waitForSelector('[data-testid="note-match"][data-phase="end"]', { timeout: 10000 })
    await tap(page, 'match-done')
    await lessonDone(page, 'v02-meet', 'lesson 2')
    const untilNow = await deviceRows(page)
    check(untilNow.singing.attempts.length === 0 && untilNow.singing.skillStates.length === 0, `the tools of lessons 1 and 2 score nothing: no round and no skill is stored (${untilNow.singing.attempts.length} rounds, ${untilNow.singing.skillStates.length} skills)`)
    await tap(page, 'next-lesson')

    // Lesson 3: the first practice round, three times, and Hot Cross Buns echoed line by line.
    const { drill, song } = walk.lesson
    await readCards(page)
    await on(page, 'lesson-try', 30000)
    await on(page, 'start', 30000)
    // In tune, an octave below the lanes.
    await singWith(rig, page, drill.takes['in-tune'])
    await songAt(page, 5.5)
    await shot(page, 'lesson-lanes')
    await on(page, 'lesson-feedback', drill.seconds * 1000 + 60000)
    let score = page.getByTestId('lesson-score')
    let said = oneLine(await score.innerText())
    let rounds = (await rowsOnce(page, (rows) => rows.singing.attempts.length >= 1)).singing.attempts
    let round = newest(rounds)
    log(`     lesson 3, sung in tune: "${said}" | tip: ${await textOf(page, 'lesson-tip')}`)
    check((await score.getAttribute('data-verdict')) === 'counted' && heardLine(said)?.[1] === String(drill.notes) && heardLine(said)?.[2] === String(drill.notes), `lesson 3, sung in tune an octave below the lanes: every note is on the note ("${said}")`)
    check(/octave lower/.test((await textOf(page, 'lesson-tip')) ?? ''), `and the singer is told the lower octave counts ("${await textOf(page, 'lesson-tip')}")`)
    if (checkRound(round, drill, 'lesson 3, in tune')) {
      check(coachAccuracy(round) >= CLEAN, `lesson 3, in tune: the Coach counts a clean round (${round.perfects} right on, ${round.goods} just inside, of ${round.total}: ${coachAccuracy(round).toFixed(2)}, clean from ${CLEAN})`)
      check(round.exerciseId === `lesson:${walk.lesson.id}` && round.sessionId === undefined, `lesson 3, in tune: stored as a round of the lesson, outside any day’s plan (${round.exerciseId})`)
    }
    // Flat by a tone and a half: heard, counted, and weak.
    await page.evaluate((url) => window.__student.arm(url), fixtureUrl(rig.base, drill.takes.flat))
    await tap(page, 'lesson-again')
    await off(page, 'lesson-feedback')
    await on(page, 'lesson-feedback', drill.seconds * 1000 + 60000)
    score = page.getByTestId('lesson-score')
    said = oneLine(await score.innerText())
    rounds = (await rowsOnce(page, (rows) => rows.singing.attempts.length >= 2)).singing.attempts
    const flat = rounds.length === 2 ? newest(rounds) : null
    log(`     lesson 3, sung flat: "${said}" | tip: ${await textOf(page, 'lesson-tip')}`)
    check((await score.getAttribute('data-verdict')) === 'counted' && heardLine(said)?.[1] === '0', `lesson 3, sung 150 cents flat: the singer is heard, and no note is on the note ("${said}")`)
    check(/under the note/.test((await textOf(page, 'lesson-tip')) ?? ''), `and the tip says which way to go ("${await textOf(page, 'lesson-tip')}")`)
    if (checkRound(flat, drill, 'lesson 3, flat')) check(coachAccuracy(flat) < 0.5 && flat.total === drill.notes && (flat.voice?.medianCents ?? 0) < -100, `lesson 3, flat: stored as a round that counted and went badly, well under the notes (${coachAccuracy(flat).toFixed(2)}, ${Math.round(flat.voice?.medianCents ?? 0)} cents)`)
    // Nobody sings.
    const lessonBefore = (await storedRows(page, 'lessons')).find((l) => l.id === walk.lesson.id)
    await page.evaluate((url) => window.__student.arm(url), fixtureUrl(rig.base, drill.takes.silence))
    await tap(page, 'lesson-again')
    await off(page, 'lesson-feedback')
    await on(page, 'lesson-feedback', drill.seconds * 1000 + 60000)
    score = page.getByTestId('lesson-score')
    const card = oneLine(await page.getByTestId('lesson-feedback').innerText())
    await timeToStore(page)
    const afterSilence = await deviceRows(page)
    const lessonAfter = (await storedRows(page, 'lessons')).find((l) => l.id === walk.lesson.id)
    check((await score.getAttribute('data-verdict')) === 'unscored' && /could not hear you/i.test(card) && !/guitar/i.test(card), `lesson 3, nobody sings: nothing is scored, and the card says so to a singer ("${card.slice(0, 110)}")`)
    check(afterSilence.singing.attempts.length === 2 && same(lessonBefore, lessonAfter), `and nothing of it is stored as a result (${afterSilence.singing.attempts.length} rounds stored, as before; the lesson’s row unchanged)`)
    const skill = afterSilence.singing.skillStates.find((s) => s.skillId === drill.sungFor.skillId)
    check(!!skill && skill.attempts === 2, `the two rounds that counted are what the skill was rated on (${skill ? `${skill.attempts} rounds, rating ${skill.rating.toFixed(1)}` : 'no skill state'})`)

    // The song of the lesson: the app sings a line, the singer sings it back.
    await tap(page, 'lesson-continue')
    await on(page, 'lesson-play', 30000)
    await on(page, 'start', 60000)
    const lanes = oneLine(await page.getByTestId('lesson-play').innerText())
    check(lanes.includes(song.title), `lesson 3 goes on to its song, ${song.title} ("${lanes.slice(0, 80)}")`)
    await singWith(rig, page, song.file)
    await on(page, 'lesson-feedback', song.seconds * 1000 + 60000)
    score = page.getByTestId('lesson-score')
    said = oneLine(await score.innerText())
    log(`     lesson 3, ${song.title} (${song.levelName}): "${said}" | tip: ${await textOf(page, 'lesson-tip')}`)
    await shot(page, 'lesson-song')
    check((await score.getAttribute('data-verdict')) === 'counted' && heardLine(said)?.[2] === String(song.notes) && Number(heardLine(said)?.[1]) >= Math.ceil(song.notes * 0.85), `lesson 3, ${song.title} echoed line by line in tune: heard as on the note ("${said}")`)
    // The run is stored a moment after the card is up, and the song's best run after that.
    const sung = await rowsOnce(page, (rows) => rows.singing.attempts.some((a) => a.kind === 'song') && !!rows.songs.find((s) => s.builtinId === song.builtinId)?.bestScores?.[String(song.level + 1)])
    const row = sung.songs.find((s) => s.builtinId === song.builtinId)
    const run = sung.singing.attempts.find((a) => a.kind === 'song')
    check(!!run && run.instrument === 'voice' && run.songId === row?.id && run.level === song.level && run.total === song.notes, `lesson 3, song: stored as a sung run of ${song.title} at "${song.levelName}" (${run ? `song ${run.songId}, level ${run.level}, ${run.total} notes` : 'no run stored'})`)
    if (run) check(coachAccuracy(run) >= CLEAN, `lesson 3, song: the Coach counts a clean run (${run.perfects} right on, ${run.goods} just inside, of ${run.total}: ${coachAccuracy(run).toFixed(2)})`)
    const item = sung.singing.songItems.find((i) => i.key === `${row?.id}:${song.level}`)
    const best = row?.bestScores?.[String(song.level + 1)]
    check(!!item && !!best && best.speed === 1, `lesson 3, song: the song has its item for that level and its best run, both on the singing side (${item ? 'item' : 'no item'}, ${best ? `best ${best.perfects + best.goods} of ${best.perfects + best.goods + best.misses}` : 'no best run'})`)
    await tap(page, 'lesson-continue')
    await lessonDone(page, walk.lesson.id, 'lesson 3')
    const next = (await deviceRows(page)).singing.lessons.find((l) => l.status === 'available')
    check(!!next && next.id.startsWith('v04'), `and lesson 4 is open (${next?.id ?? 'none open'})`)
    await guitarAsItWas(device, 'lessons')
    noErrors(errors, 'lessons')
    await context.close()
  },

  // 4. Out of the course and into a day of practice: the plan, the first exercise, a song, and "My voice is tired".
  async today(rig) {
    const { today } = rig.fixtures.walk
    const device = await walkDevice(rig, { singer: {} })
    const { context, page, errors } = device
    await device.go('/')
    await on(page, 'skip-course')
    await tap(page, 'skip-course')
    check(await there(page, 'skip-course-ask'), 'leaving the course is asked about first')
    await tap(page, 'skip-course-confirm')
    await on(page, 'plan-block', 30000)
    await page.waitForTimeout(300)
    await shot(page, 'today-plan')
    const date = await dateOn(page)
    const plan = oneLine(await page.locator('ol:has([data-testid="plan-block"])').innerText())
    check((await page.getByTestId('today-page').getAttribute('data-instrument')) === 'voice' && (await there(page, 'voice-water')) && (await there(page, 'voice-care')) && (await there(page, 'voice-tired')) && !(await there(page, 'quick-5')), `Today for singing: the plan, water nearby, the line about stopping and "My voice is tired"; no "Quick 5 minutes" ("${plan.slice(0, 100)}…")`)
    check(!/guitar|strum|fret|pluck|finger|played/i.test(plan) && plan.includes(today.warmup.skillName), `the plan speaks of singing: ${today.warmup.skillName} first, and no word about a guitar`)
    let rows = await deviceRows(page)
    const session = rows.singing.sessions[0]
    const blocks = session?.plan.blocks ?? []
    check(rows.singing.sessions.length === 1 && session.instrument === 'voice' && session.date === date && blocks.length > 0 && blocks.every((b) => b.id.startsWith('voice-')), `the day’s plan is stored for the singer: stamped, dated today, every block a singing block (${blocks.map((b) => b.id).join(', ')})`)
    // By what the blocks are, not by their ids: an id carries the date, and the takes may be from before midnight.
    const sameDay = same(blocks.map((b) => b.kind), today.blocks) && blocks[0]?.skillId === today.warmup.skillId
    check(sameDay, `and it is the day the takes were sung for (${blocks.map((b) => b.kind).join(', ')}; takes for ${today.blocks.join(', ')})`)
    if (!sameDay) throw new Error('the app planned another day than the takes were made for')

    // The first exercise. Nobody sings at first: the round is not scored, nothing is stored, and the card offers another try.
    const sing = Math.min(3, today.warmup.reps)
    let step = today.warmup.startStep
    await page.getByTestId('block-start').first().click()
    await on(page, 'block-runner')
    await on(page, 'start', 30000)
    await page.evaluate(() => window.__student.arm(null))
    await tap(page, 'start')
    await on(page, 'no-score', today.warmup.steps[step].seconds * 1000 + 60000)
    const silent = oneLine(await page.getByTestId('no-score').innerText())
    await timeToStore(page)
    rows = await deviceRows(page)
    check((await page.getByTestId('no-score').getAttribute('data-verdict')) === 'unscored' && /could not hear you/i.test(silent), `today, nobody sings the first round: the card says nothing was scored, to a singer ("${silent.slice(0, 90)}…")`)
    check(rows.singing.attempts.length === 0 && rows.singing.sessions[0].plan.blocks[0].status !== 'done', `and nothing of it is stored as a result: no round, and the block still open (${rows.singing.attempts.length} rounds)`)
    // Then three rounds, sung. A clean round moves the step up, and the card says so.
    for (let n = 1; n <= sing; n++) {
      const take = today.warmup.steps[step]
      if (!take) {
        check(false, `today, round ${n}: the app asks for a step no take was made for (step ${step})`)
        break
      }
      await page.evaluate((url) => window.__student.arm(url), fixtureUrl(rig.base, take.file))
      if (n === 1) {
        // "Try again" on the card starts the round afresh.
        await tap(page, 'no-score-retry')
        await off(page, 'no-score')
      } else {
        await tap(page, 'next-rep')
        await off(page, 'rep-card')
      }
      const card = page.locator('[data-testid="rep-card"], [data-testid="block-result"], [data-testid="no-score"]').first()
      await card.waitFor({ timeout: take.seconds * 1000 + 60000 })
      const line = await textOf(page, 'sung-line')
      const nextRound = await textOf(page, 'next-round')
      rows = await deviceRows(page)
      const stored = rows.singing.attempts.length === n ? newest(rows.singing.attempts) : null
      log(`     today, round ${n} of ${today.warmup.reps} (${take.stepLabel}): "${line}"${nextRound ? ` | ${nextRound}` : ''}`)
      if (n === 1) await shot(page, 'today-round')
      check(Number(heardLine(line)?.[1]) === take.notes && Number(heardLine(line)?.[2]) === take.notes, `today, round ${n} (${take.stepLabel}) sung in tune: every note is on the note ("${line}")`)
      if (checkRound(stored, take, `today, round ${n}`)) {
        check(coachAccuracy(stored) >= CLEAN, `today, round ${n}: the Coach counts a clean round (${stored.perfects} right on, ${stored.goods} just inside, of ${stored.total}: ${coachAccuracy(stored).toFixed(2)})`)
        check(stored.sessionId === session.id && stored.kind === 'warmup', `today, round ${n}: it belongs to the day’s session, as its warm-up (session ${stored.sessionId}, ${stored.kind})`)
      }
      if (!(await there(page, 'rep-card'))) break
      // The card names the step of the round that comes: one up after a clean round, and never more than one above where the block began.
      const top = Math.max(...Object.keys(today.warmup.steps).map(Number))
      const up = step < top
      const named = (nextRound ?? '').match(/:\s*(.+)$/)?.[1] ?? null
      if (up) check(named === today.warmup.steps[step + 1].stepLabel, `today, round ${n}: a clean round moves the step up, and the card names the step that comes ("${nextRound}")`)
      else check(/same again/.test(nextRound ?? ''), `today, round ${n}: the step has gone up once already, so the next round is the same again ("${nextRound}")`)
      const to = named === null ? step : Number(Object.keys(today.warmup.steps).find((s) => today.warmup.steps[s].stepLabel === named) ?? Number.NaN)
      if (Number.isNaN(to)) {
        check(false, `today, round ${n}: the card names a step no take was made for ("${nextRound}")`)
        break
      }
      step = to
    }
    // Enough rounds for today: the block is closed from the card, as the card offers.
    if (await there(page, 'rep-card')) await page.getByRole('button', { name: /finish early/i }).click()
    await on(page, 'block-result', 30000)
    const result = oneLine(await page.getByTestId('block-result').innerText())
    rows = await deviceRows(page)
    const done = rows.singing.sessions[0].plan.blocks[0]
    check(done.status === 'done' && rows.singing.sessions[0].completedBlockIds.includes(done.id) && !/\d+\s*%|bpm|rating/i.test(result), `the first block is finished and stored as done, and its card has no percentage, tempo or rating on it ("${result.slice(0, 90)}…")`)
    await page.getByRole('button', { name: 'Back to Today' }).click()
    await on(page, 'plan-block')

    // A song block: "Getting your song ready", then the song, and the run is saved.
    const song = today.song
    const songBlock = rows.singing.sessions[0].plan.blocks[song.block]
    const songRow = rows.songs.find((s) => s.builtinId === song.builtinId)
    check(!!songBlock && songBlock.songId === songRow?.id && songBlock.level === song.level && songBlock.speed === 1, `the plan’s first song is the one the take was sung for: ${song.title}, "${song.levelName}", at its own speed (${songBlock ? `song ${songBlock.songId}, level ${songBlock.level}, speed ${songBlock.speed}` : 'no such block'})`)
    const gettingReady = page.waitForSelector('[data-testid="song-getting-ready"]', { timeout: 15000 }).then(
      (el) => el.innerText(),
      () => null,
    )
    await page.getByTestId('plan-block').filter({ hasText: song.title }).first().getByTestId('block-start').click()
    const waiting = await gettingReady
    check(/getting your song ready/i.test(waiting ?? ''), `the song block says so while the song is made ready ("${waiting}")`)
    await on(page, 'start', 60000)
    const before = rows.singing.attempts.length
    await singWith(rig, page, song.file)
    const pass = page.locator('[data-testid="song-pass"], [data-testid="block-result"], [data-testid="no-score"]').first()
    await pass.waitFor({ timeout: song.seconds * 1000 + 60000 })
    const line = await textOf(page, 'sung-line')
    log(`     today, ${song.title} (${song.levelName}): "${line}"`)
    await shot(page, 'today-song')
    check(Number(heardLine(line)?.[2]) === song.notes && Number(heardLine(line)?.[1]) >= Math.ceil(song.notes * 0.85), `today’s song sung in tune: heard as on the note ("${line}")`)
    rows = await deviceRows(page)
    const run = rows.singing.attempts.length === before + 1 ? newest(rows.singing.attempts) : null
    check(!!run && run.kind === 'song' && run.instrument === 'voice' && run.songId === songRow?.id && run.level === song.level && run.sessionId === session.id, `the run is saved as a sung run of the day’s session (${run ? `${run.kind}, song ${run.songId}, level ${run.level}, session ${run.sessionId}` : 'nothing saved'})`)
    if (run) check(coachAccuracy(run) >= CLEAN, `and the Coach counts it clean (${run.perfects} right on, ${run.goods} just inside, of ${run.total}: ${coachAccuracy(run).toFixed(2)})`)
    const item = rows.singing.songItems.find((i) => i.key === `${songRow?.id}:${song.level}`)
    check(!!item, `with the song’s item for that level on the singing side (${item ? item.key : 'none'})`)
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await on(page, 'plan-block')

    // "My voice is tired": it asks first, then ends the day.
    const runsBefore = rows.singing.attempts.length
    await tap(page, 'voice-tired')
    const ask = (await there(page, 'voice-tired-ask')) ? oneLine(await page.getByTestId('voice-tired-ask').innerText()) : null
    rows = await deviceRows(page)
    const stillOpen = rows.singing.sessions[0].plan.blocks.filter((b) => b.status === 'pending' || b.status === 'active').length
    check(!!ask && /stop for today/i.test(ask) && rows.singing.profile[0].voice?.tiredOn === undefined && stillOpen > 0, `"My voice is tired" asks first, and nothing changes until the answer (${stillOpen} blocks still open; "${(ask ?? '').slice(0, 60)}…")`)
    await tap(page, 'voice-tired-confirm')
    await on(page, 'voice-rested', 15000)
    rows = await deviceRows(page)
    const after = rows.singing.sessions[0].plan.blocks
    check(rows.singing.profile[0].voice?.tiredOn === date && after.every((b) => b.status === 'done' || b.status === 'skipped') && rows.singing.attempts.length === runsBefore, `"Yes, stop for today" ends the day: the tired day is marked, every open block is set aside, and nothing is recorded for them (${after.map((b) => b.status).join(', ')})`)
    const rested = oneLine(await page.getByTestId('voice-rested').innerText())
    check(!(await there(page, 'session-complete')) && !(await there(page, 'voice-tired')) && /rest/i.test(rested), `and Today says rest, not "Session complete" ("${rested}")`)
    await guitarAsItWas(device, 'today')
    noErrors(errors, 'today')
    await context.close()
  },

  // 5. A song from the library: its key, its six levels, one line for practice, and a whole run.
  async song(rig) {
    const { whole, line } = rig.fixtures.walk.song
    const levels = rig.fixtures.walk.levels
    const device = await walkDevice(rig, { singer: {} })
    const { context, page, errors } = device
    await device.go('/songs')
    await on(page, 'voice-songs')
    const library = oneLine(await page.getByTestId('voice-library').innerText())
    check(library.includes(whole.title) && !/import|demo/i.test(library), `the singer’s library lists the songs to sing, ${whole.title} among them, and offers no import (${(await page.getByTestId('voice-song-open').count())} songs to open)`)
    await page.getByTestId('voice-songs').locator(':scope > *').filter({ hasText: whole.title }).first().getByTestId('voice-song-open').click()
    await on(page, 'sing-page')
    const keyNotes = await textOf(page, 'sing-key-notes')
    check((keyNotes ?? '').includes(whole.reach), `the song page shows the song in the singer’s key: "${await textOf(page, 'sing-key-title')}", "${keyNotes}" (takes sung for ${whole.reach})`)
    const names = []
    for (let n = 1; n <= levels.length; n++) names.push(oneLine(await page.getByTestId(`sing-level-${n}`).innerText()))
    check(levels.every((name, i) => names[i].includes(name)), `the six levels are there by name (${names.map((n) => n.replace(/\s*Not sung yet/, '')).join(' | ')})`)

    // "Lower" and "Higher" move the song a small step at a time, and stop where the easy notes end.
    const move = async (id) => {
      let steps = 0
      while (steps < 8 && (await page.getByTestId(id).isEnabled())) {
        const shown = await textOf(page, 'sing-key-notes')
        await tap(page, id)
        await page.waitForFunction((was) => document.querySelector('[data-testid="sing-key-notes"]')?.textContent?.replace(/\s+/g, ' ').trim() !== was, shown, { timeout: 5000 })
        steps++
      }
      return steps
    }
    const keyCard = () => page.locator('div:has(> [data-testid="sing-key-title"])').first().innerText().then(oneLine)
    const down = await move('sing-lower')
    const lowest = await keyCard()
    check(down >= 1 && !(await page.getByTestId('sing-lower').isEnabled()) && /as low as this song can go/i.test(lowest), `"Lower" moves the song ${down} small step(s) and then stops, with a line that says why ("${await textOf(page, 'sing-key-notes')}")`)
    const up = await move('sing-higher')
    const highest = await keyCard()
    check(up > down && !(await page.getByTestId('sing-higher').isEnabled()) && /as high as this song can go/i.test(highest), `"Higher" moves it ${up} small step(s) and then stops the same way ("${await textOf(page, 'sing-key-notes')}")`)
    // Back to where the app put it: that is the key the takes are in.
    for (let i = 0; i < up - down; i++) {
      const shown = await textOf(page, 'sing-key-notes')
      await tap(page, 'sing-lower')
      await page.waitForFunction((was) => document.querySelector('[data-testid="sing-key-notes"]')?.textContent?.replace(/\s+/g, ' ').trim() !== was, shown, { timeout: 5000 })
    }
    let rows = await deviceRows(page)
    const nudge = rows.singing.profile[0].voice?.keyNudge?.[whole.builtinId] ?? 0
    check((await textOf(page, 'sing-key-notes')) === keyNotes && nudge === 0, `moved back by as many steps, the song is where it was (${await textOf(page, 'sing-key-notes')}; stored key choice ${nudge})`)
    await shot(page, 'song-page')

    // One line for practice: sung, shown, and not saved. The line is one whose notes no other line of
    // the song has (the fixture writer holds its take to that), so "heard as on the note" also says
    // that the line which opened is the line that was picked.
    const row = rows.songs.find((s) => s.builtinId === whole.builtinId)
    await tap(page, `sing-level-${whole.level + 1}`)
    await page.getByTestId('sing-line').selectOption(String(line.onlyLine))
    await tap(page, 'sing-open')
    await on(page, 'start', 60000)
    await singWith(rig, page, line.file)
    await on(page, 'results', line.seconds * 1000 + 60000)
    let said = await textOf(page, 'sing-result-line')
    let card = oneLine(await page.getByTestId('results').innerText())
    log(`     one line of ${whole.title}: "${said}"`)
    await timeToStore(page)
    rows = await deviceRows(page)
    const rowAfterLine = rows.songs.find((s) => s.builtinId === whole.builtinId)
    check(Number(heardLine(said)?.[2]) === line.notes && Number(heardLine(said)?.[1]) >= Math.ceil(line.notes * 0.85), `"Practise one line": line ${line.onlyLine + 1} is the line that opens, with its ${line.notes} notes, and it is heard as on the note ("${said}")`)
    check(/practice line/i.test(card) && /not saved/i.test(card), `and its card says it is practice ("${card.slice(0, 110)}")`)
    check(rows.singing.attempts.length === 0 && rows.singing.songItems.length === 0 && same(row, rowAfterLine), `and it is not saved as a result: no run, no item, the song’s row untouched (${rows.singing.attempts.length} runs, ${rows.singing.songItems.length} items)`)
    await tap(page, 'sing-back')
    await on(page, 'sing-page')

    // The whole song at "Whole tune": saved.
    await page.getByTestId('sing-line').selectOption('')
    await tap(page, 'sing-open')
    await on(page, 'start', 60000)
    await singWith(rig, page, whole.file)
    await on(page, 'results', whole.seconds * 1000 + 60000)
    said = await textOf(page, 'sing-result-line')
    card = oneLine(await page.getByTestId('results').innerText())
    log(`     ${whole.title}, "${whole.levelName}": "${said}"`)
    await shot(page, 'song-result')
    check(Number(heardLine(said)?.[2]) === whole.notes && Number(heardLine(said)?.[1]) >= Math.ceil(whole.notes * 0.85) && !/practice line/i.test(card), `the whole song at "${whole.levelName}" sung in tune: heard as on the note ("${said}")`)
    check(!/\d+\s*%|score|stars?/i.test(card), `its result has no stars, score or percentage ("${card.slice(0, 100)}…")`)
    // "Sing again" is held back for the moment the run takes to be saved.
    await page.waitForFunction(() => document.querySelector('[data-testid="sing-again"]')?.disabled === false, null, { timeout: 10000 }).catch(() => {})
    rows = await deviceRows(page)
    const run = newest(rows.singing.attempts)
    const saved = rows.songs.find((s) => s.builtinId === whole.builtinId)
    const best = saved?.bestScores?.[String(whole.level + 1)]
    check(rows.singing.attempts.length === 1 && run.kind === 'song' && run.instrument === 'voice' && run.songId === saved.id && run.level === whole.level, `the whole run is saved as a sung run of the song at that level (${run ? `${run.kind}, song ${run.songId}, level ${run.level}` : 'nothing saved'})`)
    if (run) check(coachAccuracy(run) >= CLEAN, `and the Coach counts it clean (${run.perfects} right on, ${run.goods} just inside, of ${run.total}: ${coachAccuracy(run).toFixed(2)})`)
    check(!!best && best.speed === 1 && saved.playCount === 1 && rows.singing.songItems.some((i) => i.key === `${saved.id}:${whole.level}`), `with its best run under the level’s number, at speed 1, and the song’s item (${best ? `best ${best.perfects + best.goods} of ${best.perfects + best.goods + best.misses}` : 'no best run'}, sung ${saved?.playCount} time(s))`)
    await tap(page, 'sing-back')
    await on(page, 'sing-page')
    const levelNow = oneLine(await page.getByTestId(`sing-level-${whole.level + 1}`).innerText())
    check(/best so far/i.test(levelNow), `back on the song page, the level shows its best run ("${levelNow}")`)
    await guitarAsItWas(device, 'song')
    noErrors(errors, 'song')
    await context.close()
  },

  // 6. The weekly check: one task for a singer who has just set up, sung well, and a report in a singer's words.
  async check(rig) {
    // The check as the fixture writer built it for this singer, by the calls of the check screen: how
    // many tasks, and the round of the first. (One task, and its round is the one the early proof sings.)
    const drill = rig.fixtures.walk.check
    const device = await walkDevice(rig, { singer: {} })
    const { context, page, errors } = device
    await device.go('/test/checkpoint?instrument=voice')
    await on(page, 'test-start')
    const intro = oneLine(await page.getByTestId('test-flow').innerText())
    check(/weekly check/i.test(intro) && /sung/.test(intro) && !/guitar|played|calibrat/i.test(intro), `the weekly check opens for a singer, without asking for a sound sync first ("${intro.slice(0, 90)}…")`)
    await tap(page, 'test-start')
    await on(page, 'task-play')
    const task = oneLine(await page.getByTestId('test-flow').innerText())
    const expected = new RegExp(`task 1 of ${drill.tasks}\\b`, 'i').test(task) && drill.tasks === 1 && task.includes(drill.stepLabel)
    check(expected, `its one task is the round the takes were sung for: the first skill on its first step, "${drill.stepLabel}" ("${task.slice(0, 110)}…")`)
    check(/8 notes in every 10/.test(task) && !/\bms\b|bpm|%/.test(task), 'the task says what a pass takes in notes, with no tempo, timing or percentage')
    if (!expected) throw new Error('the check asks for another task than the takes were made for')
    await tap(page, 'task-play')
    await on(page, 'start', 30000)
    await singWith(rig, page, drill.takes['in-tune'])
    await on(page, 'task-next', drill.seconds * 1000 + 60000)
    const result = oneLine(await page.getByTestId('test-flow').innerText())
    const sung = await textOf(page, 'task-sung')
    log(`     the check’s task: ${sung}`)
    log(`     its card: ${result}`)
    check(Number(heardLine(sung)?.[1]) === drill.notes && !/\bms\b|%|accuracy|timing|spread/i.test(result), `one task done well: its card counts the notes, with no timing and no percentage on it ("${sung}")`)
    await tap(page, 'task-next')
    await on(page, 'test-report', 30000)
    const report = oneLine(await page.getByTestId('test-report').innerText())
    await shot(page, 'check-report')
    const rows = await deviceRows(page)
    const stored = rows.singing.tests[0]
    check(/weekly check/i.test(report) && !/guitar|played|\bms\b|bpm|\d+\s*%|rating/i.test(report), `the report is in a singer’s words: no tempo, timing, percentage or rating ("${report.slice(0, 120)}…")`)
    check(rows.singing.tests.length === 1 && stored.type === 'checkpoint' && stored.instrument === 'voice' && stored.results.length === 1 && stored.results[0].passed === true && report.includes(stored.report.headline), `the check is stored for the singer, with its one task passed and the headline the report shows ("${stored?.report.headline}")`)
    const run = stored?.results[0]?.attempt
    if (run && checkRound(run, drill, 'the check’s task', { placed: false })) check(coachAccuracy(run) >= CLEAN, `the check’s task: the Coach counts a clean round (${run.perfects} right on, ${run.goods} just inside, of ${run.total}: ${coachAccuracy(run).toFixed(2)})`)
    check(rows.singing.attempts.length === 1 && rows.singing.attempts[0].kind === 'test' && rows.guitar.tests.length === 0, `its run is among the singer’s runs as a check, and no guitar check is stored (${rows.singing.attempts.map((a) => a.kind).join(', ')})`)
    await guitarAsItWas(device, 'check')
    noErrors(errors, 'check')
    await context.close()
  },

  // 7. Progress and Settings for a singer: the skill map, a backup, a reset of singing alone, and the backup put back.
  async backup(rig) {
    const walk = rig.fixtures.walk
    const { whole } = walk.song
    const lesson = walk.lesson
    // A singer who left lesson 3 just before its song, with a day of practice and a sung song behind them.
    const device = await walkDevice(rig, { singer: { atSongOf: lesson.id } })
    const { context, page, errors } = device
    await device.go('/')
    await on(page, 'skip-course')
    await tap(page, 'skip-course')
    await tap(page, 'skip-course-confirm')
    await on(page, 'plan-block', 30000)
    let rows = await deviceRows(page)
    const songRow = rows.songs.find((s) => s.builtinId === whole.builtinId)
    await device.go(`/sing/${songRow.id}?level=${whole.level}`)
    await on(page, 'sing-open')
    await tap(page, 'sing-open')
    await on(page, 'start', 60000)
    await singWith(rig, page, whole.file)
    await on(page, 'results', whole.seconds * 1000 + 60000)
    await page.waitForFunction(() => document.querySelector('[data-testid="sing-again"]')?.disabled === false, null, { timeout: 10000 }).catch(() => {})
    log(`     ${whole.title}, "${whole.levelName}": "${await textOf(page, 'sing-result-line')}"`)
    await tap(page, 'sing-back')
    await on(page, 'sing-page')

    // Progress: the skill map is the singer's.
    await device.go('/progress')
    const map = page.locator('section[aria-label="Skill map"]')
    await map.waitFor({ timeout: 20000 })
    const mapText = oneLine(await map.innerText())
    const bars = await map.getByRole('progressbar').count()
    check(walk.skills.singing.every((name) => mapText.includes(name)) && bars === walk.skills.singing.length, `Progress for a singer: the skill map shows the ${walk.skills.singing.length} singing skills (${bars} bars: ${walk.skills.singing.slice(0, 3).join(', ')}, …)`)
    const strays = walk.skills.guitar.filter((name) => mapText.includes(name))
    check(strays.length === 0, `and none of the guitar’s${strays.length ? ` (found: ${strays.join(', ')})` : ''}`)
    await shot(page, 'progress')

    // Settings: the singing card, and a backup of everything.
    await device.go('/settings')
    await on(page, 'singing-settings')
    // The card draws the easy notes once the singing profile has been read.
    await page.getByTestId('singing-settings').getByTestId('easy-notes-names').waitFor({ timeout: 10000 }).catch(() => {})
    const cardText = oneLine(await page.getByTestId('singing-settings').innerText())
    check(cardText.includes(walk.rangeNames) && /headphones/i.test(cardText), `Settings has a "Singing" card with the easy notes by name and the headphones switch ("${cardText.slice(0, 70)}…")`)
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), tap(page, 'data-export')])
    const backupFile = path.join(OUT, `singer-backup${SUFFIX}.json`)
    await download.saveAs(backupFile)
    const backup = JSON.parse(readFileSync(backupFile, 'utf8'))
    rows = await deviceRows(page)
    const beforeReset = rows
    const held = (name) => (backup[name] ?? []).length === rows.guitar[name].length + rows.singing[name].length
    check(backup.version === 2 && (backup.profiles ?? []).some((p) => p.id === 2) && ['attempts', 'sessions', 'skillStates', 'songItems', 'lessons', 'milestones', 'tests'].every(held), `the backup holds both sides, every row of each (guitar: ${countsOf(rows.guitar)}; singing: ${countsOf(rows.singing)})`)
    check(rows.singing.sessions.length === 1 && rows.singing.attempts.length >= 1 && rows.singing.songItems.length >= 1 && rows.singing.skillStates.length >= 1 && rows.singing.lessons.length === 10, 'and the singer has something of everything to lose: a day’s plan, a sung run, a song item, a skill, the lessons')
    // No song is in a backup, but every song row is listed by its number, and a bundled song with what its row remembers.
    const listed = backup.songIndex ?? []
    const sungRow = rows.songs.find((s) => s.builtinId === whole.builtinId)
    const sungRef = listed.find((ref) => ref.id === sungRow?.id)
    check(listed.length === rows.songs.length && sungRef?.builtinId === whole.builtinId && sungRef?.playCount === sungRow.playCount && sungRow.playCount >= 1 && same(sungRef?.bestScores, sungRow.bestScores) && listed.every((ref) => !('chart' in ref)), `it lists every song of the device by its number, with what the sung song remembers and nothing of a song itself (${listed.length} listed, ${rows.songs.length} songs; ${whole.title}: sung ${sungRef?.playCount} time(s))`)

    // Reset singing only.
    await tap(page, 'data-reset-voice')
    const warning = await textOf(page, 'data-reset-warning')
    check(/singing/i.test(warning ?? '') && /guitar data is not touched/i.test(warning ?? ''), `"Reset singing…" says what goes and what stays before anything is deleted ("${(warning ?? '').slice(0, 90)}…")`)
    await tap(page, 'data-reset-confirm')
    // The switch still says "Singing", and there is no singer any more: the app opens the singing set-up.
    const setUpAgain = await page.waitForSelector('[data-testid="start-here"][data-instrument="voice"]', { timeout: 20000 }).then(
      () => true,
      () => false,
    )
    rows = await deviceRows(page)
    const blank = rows.singing.profile.every((p) => p.experience === undefined && p.voice?.range === undefined)
    check(countsOf({ ...rows.singing, profile: [] }) === 'nothing' && blank, `the reset takes every singing row: lessons, plan, runs, skills, song items and the easy notes (left: ${countsOf({ ...rows.singing, profile: [] })}${rows.singing.profile.length ? ', and an empty singing profile row' : ''})`)
    check(changedTables(device.guitar, rows.guitar).length === 0, `and no guitar row (${countsOf(rows.guitar)})${changedTables(device.guitar, rows.guitar).length ? `; changed: ${changedTables(device.guitar, rows.guitar).join(', ')}` : ''}`)
    const sungSongs = (from) => from.songs.filter((s) => s.instrument === 'voice')
    const sameSongs = (from) => same(sungSongs(from).map((s) => [s.id, s.builtinId]), sungSongs(beforeReset).map((s) => [s.id, s.builtinId]))
    check(sameSongs(rows), `the songs are kept, as the warning said: each song to sing is still there under its number (${sungSongs(rows).length} songs)`)
    // What a sung song remembers of the singer (its best runs, how often it was sung, the level sung
    // last) is kept on the song's row, and is practice history: the reset takes it with the rest.
    const asNew = (song) => !song.playCount && Object.keys(song.bestScores ?? {}).length === 0 && (song.lastLevel ?? null) === null
    const remembered = sungSongs(beforeReset).filter((song) => !asNew(song)).length
    const stillRemembered = sungSongs(rows).filter((song) => !asNew(song))
    check(remembered >= 1 && stillRemembered.length === 0, `and they are as new: no best run, no count of how often a song was sung (${remembered} song(s) had been sung${stillRemembered.length ? `; still remembered: ${stillRemembered.map((song) => song.title).join(', ')}` : ''})`)
    check(setUpAgain, 'with the singer gone and the switch still on "Singing", the app opens the singing set-up')
    if (!setUpAgain) throw new Error('after the reset of singing the set-up did not open')
    // The screen that made the reset is gone before its "done" line can be read, so the line is said here.
    const landed = await textOf(page, 'start-notice')
    check(landed === 'Singing training data reset.' && (await page.getByTestId('start-notice').getAttribute('role')) === 'status', `and the set-up says what was just done, in place of the screen that did it ("${landed}")`)

    // Back to the guitar side to reach Settings, and the backup goes back in.
    await tap(page, 'start-back-to-guitar')
    await page.waitForSelector('[data-testid="today-page"][data-instrument="guitar"]', { timeout: 15000 })
    await device.go('/settings')
    await on(page, 'data-import')
    await page.locator('input[type="file"]').first().setInputFiles(backupFile)
    await on(page, 'import-confirm')
    const question = oneLine(await page.getByTestId('import-confirm').innerText())
    check(/guitar/i.test(question) && /singing/i.test(question), `the question before the import says the file replaces guitar and singing ("${question.slice(0, 110)}…")`)
    await tap(page, 'import-confirm-yes')
    await page.waitForFunction(() => /imported/i.test(document.querySelector('[data-testid="data-status"]')?.textContent ?? ''), null, { timeout: 20000 })
    log(`     ${await textOf(page, 'data-status')}`)
    rows = await deviceRows(page)
    const lost = changedTables(beforeReset.singing, rows.singing)
    check(lost.length === 0, `after the import the singing is back, row for row (${countsOf(rows.singing)})${lost.length ? `; not as before: ${lost.join(', ')}` : ''}`)
    await guitarAsItWas(device, 'after the import')
    // What was sung is back with the rows (the run and the song's item, above). A backup holds no songs,
    // but it lists them, and says for each bundled song what its row remembered: the import finds the
    // song here and puts that back on its row. Without it a level the singer had sung well read "Not
    // sung yet" beside the run that says otherwise.
    check(sameSongs(rows), `the songs to sing are there, each under the number its runs know it by (${sungSongs(rows).length} songs)`)
    const memory = (from) => sungSongs(from).map((s) => [s.id, s.playCount, s.lastLevel, s.bestScores])
    const forgotten = sungSongs(rows).filter((song, i) => !same(memory(rows)[i], memory(beforeReset)[i]))
    check(remembered >= 1 && forgotten.length === 0, `and what each remembered is back with the backup: how often it was sung, the level sung last and its best runs (${remembered} song(s) had been sung${forgotten.length ? `; not as before: ${forgotten.map((song) => song.title).join(', ')}` : ''})`)

    // The singer is back on the screen too: Today, the library, and the song of the lesson that was left.
    await device.go('/')
    await tap(page, 'instrument-voice')
    const dayAgain = await page.waitForSelector('[data-testid="today-page"][data-instrument="voice"] [data-testid="plan-block"]', { timeout: 20000 }).then(
      () => true,
      () => false,
    )
    check(dayAgain && !(await there(page, 'start-here')), 'tapping "Singing" shows the singer’s day again, not the set-up')
    await device.go('/songs')
    await on(page, 'voice-songs')
    const library = oneLine(await page.getByTestId('voice-songs').innerText())
    check(library.includes(whole.title) && (await page.getByTestId('voice-song-open').count()) >= 1, `the library lists the songs to sing again, ${whole.title} among them, each ready to open`)
    await device.go(`/lessons/${lesson.id}`)
    await on(page, 'lesson-resume', 20000)
    check((await page.getByTestId('lesson-resume').getAttribute('data-step')) === 'play', `lesson ${lesson.number}, left before its song, offers the song (“${oneLine(await page.getByTestId('lesson-resume').innerText()).slice(0, 80)}”)`)
    await tap(page, 'lesson-resume-continue')
    await on(page, 'lesson-play', 30000)
    const opened = await on(page, 'start', 60000).then(
      () => true,
      () => false,
    )
    check(opened && oneLine(await page.getByTestId('lesson-play').innerText()).includes(lesson.song.title), `and the song of the lesson opens, ready to be sung (${lesson.song.title})`)
    noErrors(errors, 'backup')
    await context.close()
  },

  // 8. Back to the guitar: its rows, its day, and its tuner, after sung screens have had the microphone.
  async 'back-to-guitar'(rig) {
    const walk = rig.fixtures.walk
    // A singer who goes straight to daily practice, so the singing side has a day of its own today.
    const device = await walkDevice(rig, { singer: { experience: 'played' } })
    const { context, page, errors } = device
    await device.go('/')
    await page.waitForSelector('[data-testid="today-page"][data-instrument="voice"]', { timeout: 20000 })
    await on(page, 'plan-block', 30000)
    // Two sung screens take the microphone and set the detector for a voice: "My voice", and a round of the day.
    await page.getByRole('link', { name: 'My voice' }).first().click()
    await on(page, 'range-see')
    await tap(page, 'range-see')
    await on(page, 'range-stop', 15000)
    const onMyVoice = await detectorOf(page)
    await device.go('/')
    await on(page, 'plan-block')
    const afterMyVoice = await detectorOf(page)
    await page.evaluate(() => window.__student.arm(null))
    await page.getByTestId('block-start').first().click()
    await on(page, 'start', 30000)
    await tap(page, 'start')
    await songAt(page, 1)
    const inRound = await detectorOf(page)
    check(!!onMyVoice && !!inRound && onMyVoice.maxFreq <= 1200 && inRound.maxFreq <= 1200 && inRound.minFreq >= 55, `the sung screens listen where a voice is ("My voice": ${hz(onMyVoice)}; a round of the day: ${hz(inRound)})`)
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await on(page, 'plan-block')
    const afterRound = await detectorOf(page)
    // Read here, when each sung screen has just been left and before any other screen opens the
    // microphone. A microphone that is opened afresh gets the whole range anyway; the one that matters
    // is a microphone the next screen takes over as it is (the tuner then moves the lower edge only).
    const handedBack = (d) => !!d && d.minFreq === 55 && d.maxFreq === 1500
    check(handedBack(afterMyVoice) && handedBack(afterRound), `and each hands the detector back with the whole range of a guitar as it is left ("My voice": ${hz(afterMyVoice)}; the round: ${hz(afterRound)})`)

    // Back to "Guitar": the guitar's own day, and every row as it was.
    await tap(page, 'instrument-guitar')
    await page.waitForSelector('[data-testid="today-page"][data-instrument="guitar"]', { timeout: 15000 })
    await on(page, 'plan-block', 20000)
    const today = oneLine(await page.getByTestId('today-page').innerText())
    check((await there(page, 'quick-5')) && !(await there(page, 'voice-care')) && !(await there(page, 'voice-tired')), `back on "Guitar", Today is the guitar’s day: its plan and "Quick 5 minutes", and nothing about a voice ("${today.slice(0, 80)}…")`)
    await page.waitForTimeout(500)
    await guitarAsItWas(device, 'back on the guitar side')
    const rows = await deviceRows(page)
    const date = await dateOn(page)
    const guitarDay = rows.guitar.sessions.filter((s) => s.date === date && s.instrument === 'guitar')
    const singingDay = rows.singing.sessions.filter((s) => s.date === date && s.instrument === 'voice')
    check(guitarDay.length === 1 && singingDay.length === 1, `a guitar session and a singing session are stored for the same date (${date}: ${guitarDay.length} guitar, ${singingDay.length} singing)`)

    // The tuner, in the guitar's place in the menu again, still reads a low E.
    check((await page.getByRole('link', { name: 'Tuner' }).count()) > 0 && (await page.getByRole('link', { name: 'My voice' }).count()) === 0, 'the menu has the tuner again where a singer has "My voice"')
    await page.getByRole('link', { name: 'Tuner' }).first().click()
    await page.getByRole('button', { name: /start listening/i }).click()
    await page.evaluate((url) => window.__student.noodle(url), fixtureUrl(rig.base, walk.tuner.file))
    await page.getByLabel('Details').check()
    const read = await page
      .waitForFunction(() => /\d+(\.\d+)?\s*Hz\s*·\s*target/.test(document.querySelector('main')?.innerText ?? ''), null, { timeout: 15000 })
      .then(
        () => true,
        () => false,
      )
    await page.waitForTimeout(600)
    const tuner = oneLine(await page.locator('main').innerText())
    const heard = Number((tuner.match(/([\d.]+)\s*Hz\s*·\s*target/) ?? [])[1])
    const target = Number((tuner.match(/target\s*([\d.]+)\s*Hz/) ?? [])[1])
    await shot(page, 'tuner')
    log(`     the tuner: ${heard} Hz, target ${target} Hz, "${await textOf(page, 'tuner-verdict')}"`)
    check(read && Math.abs(heard - walk.tuner.hz) < 2 && Math.abs(target - walk.tuner.hz) < 0.2, `after the sung screens the guitar tuner still reads a low E (${heard} Hz heard, tuning to ${target} Hz)`)
    const listening = await detectorOf(page)
    check(!!listening && listening.minFreq <= 55 && listening.maxFreq === 1500, `and the detector has the whole range of a guitar again (${hz(listening)})`)
    await page.evaluate(() => window.__student.rest())

    // Every part ends on "every guitar row is as it was". This is where that sentence is shown to come
    // out otherwise when a row did change: one guitar skill rating is moved behind the app's back.
    const moved = await page.evaluate(async () => {
      const db = await new Promise((res, rej) => {
        const req = indexedDB.open('guitar-trainer')
        req.onsuccess = () => res(req.result)
        req.onerror = () => rej(req.error)
      })
      const store = db.transaction('skillStates', 'readwrite').objectStore('skillStates')
      const rows = await new Promise((res, rej) => {
        const req = store.getAll()
        req.onsuccess = () => res(req.result)
        req.onerror = () => rej(req.error)
      })
      const row = rows.find((r) => !String(r.skillId).startsWith('voice.'))
      if (row) {
        await new Promise((res, rej) => {
          const req = store.put({ ...row, rating: row.rating + 1 })
          req.onsuccess = () => res()
          req.onerror = () => rej(req.error)
        })
      }
      db.close()
      return row?.skillId ?? null
    })
    const seen = changedTables(device.guitar, (await deviceRows(page)).guitar)
    check(moved !== null && same(seen, ['skillStates']), `the comparison of guitar rows sees a row that did change: the rating of ${moved} moved by hand shows as a change in skillStates, and nowhere else (${seen.join(', ') || 'no change seen'})`)
    noErrors(errors, 'back-to-guitar')
    await context.close()
  },
}

async function walk(rig) {
  log('the walk: the singing side as a person meets it, part by part')
  for (const [name, part] of Object.entries(WALK)) {
    if (!wanted(name)) continue
    log(`· ${name}`)
    const began = Date.now()
    try {
      await part(rig)
      log(`  ${name}: ${Math.round((Date.now() - began) / 1000)} s`)
    } catch (err) {
      check(false, `${name}: ${err.message.split('\n')[0]}`)
      // What the part was looking at when it gave up.
      for (const context of rig.browser.contexts()) for (const page of context.pages()) await page.screenshot({ path: path.join(OUT, `singer-walk-${name}-gave-up${SUFFIX}.png`) }).catch(() => {})
    } finally {
      // A part that gave up half-way leaves its device open, perhaps with a song still playing on it.
      for (const context of rig.browser.contexts()) await context.close().catch(() => {})
    }
  }
}

/**
 * What `ONLY` can name: each check of the early proof and each part of the walk, and the two of them
 * whole (`proof`, `walk`).
 */
const PROOF = ['hidden', 'switches', ...Object.keys(TAKES)]
const NAMES = ['proof', ...PROOF, 'walk', ...Object.keys(WALK)]
const wanted = (name) => !ONLY || ONLY.includes(name) || ONLY.includes(PROOF.includes(name) ? 'proof' : 'walk')

/** What a typed address that leads nowhere shows, once the app has settled. */
async function pageText(rig, route, voice) {
  const { context, page } = await openDevice(rig, route, { voice })
  await page.waitForFunction(() => (document.getElementById('root')?.innerText ?? '').trim().length > 0, null, { timeout: 20000 })
  await page.waitForTimeout(500)
  const text = oneLine(await page.evaluate(() => document.getElementById('root').innerText))
  const player = (await page.getByTestId('voice-check').count()) + (await page.getByTestId('start').count())
  await context.close()
  return { text, player }
}

async function voiceCheck(rig) {
  log('the early proof: one sung exercise in the real player (/voice-check)')

  // Hidden from every device that has not stored the key, released or not: without it the address is like any other that does not exist.
  if (wanted('hidden')) {
    const hidden = await pageText(rig, '/voice-check', false)
    const nowhere = await pageText(rig, '/no-such-page', false)
    check(hidden.player === 0 && hidden.text === nowhere.text, `without the preview key /voice-check does not exist (it shows "${hidden.text.slice(0, 60)}", as any unknown address does)`)
  }

  const opened = await openVoiceCheck(rig).catch((err) => err)
  const ready = !(opened instanceof Error)
  check(ready, `with the preview key /voice-check opens with the player ready${ready ? '' : ` (${opened.message.split('\n')[0]})`}`)
  if (!ready) return
  // The page and the takes are built from the same code: a build that is older than the takes shows another
  // exercise, or the same exercise with other notes in it (its name only tells how it was asked for).
  const root = opened.page.getByTestId('voice-check')
  const shown = { exercise: await root.getAttribute('data-exercise'), chart: await root.getAttribute('data-chart') }
  const sungFor = rig.fixtures.voiceCheck
  check(shown.exercise === sungFor.exercise, `the page shows the exercise the takes were sung for (${shown.exercise}, takes for ${sungFor.exercise})`)
  check(shown.chart === sungFor.chart, `with the notes the takes hold, each where the takes have it (${shown.chart}; takes: ${sungFor.chart})`)
  await opened.context.close()
  if (shown.exercise !== sungFor.exercise || shown.chart !== sungFor.chart) return

  if (wanted('switches')) await switches(rig).catch((err) => check(false, `switches: ${err.message.split('\n')[0]}`))

  for (const [take, run] of Object.entries(TAKES)) {
    if (!wanted(take)) continue
    try {
      await run(rig)
    } catch (err) {
      check(false, `${take}: ${err.message.split('\n')[0]}`)
    } finally {
      // A take that gave up half-way leaves its device open, with the song still playing on it.
      for (const context of rig.browser.contexts()) await context.close().catch(() => {})
    }
  }
}

/** The parts of the check, and what each is called in the log when two run side by side. */
const PARTS = [
  { name: 'proof', run: voiceCheck, names: PROOF },
  { name: 'walk', run: walk, names: Object.keys(WALK) },
]

/**
 * How many parts run at the same time: both by default, each in a browser of its own, which nearly
 * halves the wait (about nine minutes; one after the other the early proof takes a good seven and the
 * walk close to nine, most of it sung rounds that last as long as they last). A sung run is light work
 * for a machine, and its scoring has room for a clock that is a little late; `JOBS=1` runs the parts
 * one after the other, for a machine that is busy with something else.
 */
const JOBS = process.env.JOBS === '1' ? 1 : 2

async function main() {
  // A mistyped name would otherwise run nothing and report that the singer passed.
  const unknown = (ONLY ?? []).filter((name) => !NAMES.includes(name))
  if (unknown.length) throw new Error(`ONLY names no check: ${unknown.join(', ')}. There are: ${NAMES.join(', ')}`)
  if (!process.env.BASE_URL && !process.env.SKIP_BUILD) {
    log('building the app…')
    const build = spawnSync('npx', ['vite', 'build'], { env: process.env, encoding: 'utf8' })
    if (build.status !== 0) throw new Error(`the app does not build:\n${build.stdout}\n${build.stderr}`)
  }
  if (process.env.SKIP_TAKES) log('using the takes already rendered')
  else {
    log('rendering the takes…')
    renderFixtures(['src/features/play/voice/e2eVoiceFixtures.test.ts'], 'the takes')
  }
  const fixtures = { voiceCheck: readFixture('voice-check.json'), walk: readFixture('singer-walk.json') }
  const preview = await startPreview()
  const parts = PARTS.filter((part) => part.names.some(wanted))
  const sideBySide = JOBS > 1 && parts.length > 1
  // Each part has a browser of its own: a part that gives up closes every device of its browser.
  const run = async (part) => {
    const browser = await chromium.launch({ args: BROWSER_ARGS })
    try {
      await part.run({ browser, base: preview.url.replace(/\/$/, ''), fixtures })
    } catch (err) {
      check(false, `${part.name}: ${err.message.split('\n')[0]}`)
    } finally {
      await browser.close()
    }
  }
  try {
    if (sideBySide) await Promise.all(parts.map((part) => running.run(part.name, () => run(part))))
    else for (const part of parts) await run(part)
  } finally {
    preview.stop()
  }
  if (failures.length) {
    log(`${failures.length} check(s) failed:`)
    for (const f of failures) log('  -', f)
    process.exit(1)
  }
  log('the virtual singer passed')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
