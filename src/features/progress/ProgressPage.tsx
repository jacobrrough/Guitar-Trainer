import { Award, Download, Trash2, TrendingUp, Upload } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { voiceEnabled } from '../../app/features'
import { isIOS } from '../../app/platform'
import { useSettings } from '../../app/settings'
import { Badge, Button, Card, PageHeader, cx } from '../../components/ui'
import { rangeToSingIn, updatePrefs } from '../../training/coach'
import { activeInstrument, courseFor, instrumentOf, skillsFor } from '../../training/instruments'
import { exportTrainingData } from '../../training/store'
import type { TestRecord } from '../../training/types'
import { useLearnerModel, useMilestones, useRecentAttempts, useTests } from '../../training/useTraining'
import { voiceMaxSteps } from '../../training/voicePlan'
import { ImportConfirm } from '../settings/ImportConfirm'
import { pickBackup, resetAndSay, restoreAndSay, type PickedBackup } from '../settings/dataSection'
import { importFlow, resetWarning, type ImportEvent, type ImportFlow, type ResetScope } from '../settings/importConfirm'
import { bandCounts, checkAllWell, checkBadge, checkListWords, checkTally, lastCheckDay, practiceStreakDays, ratingSeries, weeklyMinutes } from './progressStats'
import { MilestoneList } from './MilestoneList'
import { SkillMap } from './SkillMap'

/**
 * One number of the top row with its label. The small line under it is cut short where it does not
 * fit, as it always was; with `wrap` it goes on to a second line instead. A singer's page asks for
 * that: on a 320 px phone a tile has 104 px for its words, and "mastered / strong / total" and
 * "Check: 1 of 1 done well" both ended in dots. (Exported for the test that holds it to that.)
 */
export function Tile({ label, value, sub, wrap = false }: { label: string; value: string; sub?: string; wrap?: boolean }) {
  return (
    <Card>
      <div className="text-xs uppercase tracking-wide text-muted">{label}</div>
      <div className="mt-1 text-2xl font-bold tabular-nums">{value}</div>
      {sub && <div className={cx('mt-1', !wrap && 'truncate', 'text-xs text-muted')}>{sub}</div>}
    </Card>
  )
}

/**
 * The headline of a sung check in its line of the list. On a phone the badge, the date and the count
 * leave it 21 px of the 151 it needs (at 320 px; 94 px on an iPhone 15), and all that showed was "C…".
 * Under the `sm` step it stands on a line of its own, below the three; from there up it is the line
 * it always was.
 */
const SUNG_HEADLINE = 'order-last basis-full sm:order-none sm:min-w-0 sm:flex-1 sm:basis-0 sm:truncate'

/**
 * One check in the list: its badge, its date, the first line of its report and how many tasks went
 * well, in the words of the check's own instrument (a sung check is a "check", done well). Whose line
 * it is is read from the record, so a guitar check is drawn as it always was whatever is on screen.
 * (Exported for the test that holds it to that.)
 */
export function CheckRow({ check }: { check: TestRecord }) {
  return (
    <li className="flex flex-wrap items-center gap-2 py-2 text-sm">
      <Badge tone="accent">{checkBadge(check)}</Badge>
      <span className="text-xs text-muted">{new Date(check.at).toLocaleDateString()}</span>
      <span className={instrumentOf(check) === 'voice' ? SUNG_HEADLINE : 'min-w-0 flex-1 truncate'}>{check.report.headline}</span>
      <Badge tone={checkAllWell(check) ? 'ok' : 'default'}>{checkTally(check)}</Badge>
    </li>
  )
}

function WeeklyChart({ data }: { data: { weekStart: string; minutes: number }[] }) {
  const W = 320
  const H = 130
  const max = Math.max(30, ...data.map((d) => d.minutes))
  const slot = (W - 8) / data.length
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Minutes practised per week, last 8 weeks">
      {data.map((d, i) => {
        const h = (d.minutes / max) * (H - 36)
        const x = 4 + i * slot + slot * 0.15
        const w = slot * 0.7
        const [, m, day] = d.weekStart.split('-')
        return (
          <g key={d.weekStart}>
            <rect
              x={x}
              y={H - 18 - h}
              width={w}
              height={Math.max(h, 1)}
              rx="3"
              fill="var(--color-accent)"
              opacity={d.minutes > 0 ? 1 : 0.25}
            />
            {d.minutes > 0 && (
              <text x={x + w / 2} y={H - 22 - h} textAnchor="middle" fontSize="9" fill="var(--color-muted)">
                {Math.round(d.minutes)}
              </text>
            )}
            <text x={x + w / 2} y={H - 5} textAnchor="middle" fontSize="9" fill="var(--color-muted)">
              {`${Number(m)}/${Number(day)}`}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

/** What the Reset button of this page is called for a screen reader: it resets the instrument on screen. */
const RESET_ARIA: Record<ResetScope, string> = {
  guitar: 'Reset guitar training data',
  voice: 'Reset singing training data',
  both: 'Reset all training data',
}

/**
 * Progress of the instrument on screen (the guitar until the singing side is switched to): its skills,
 * its practice time, its checks and its milestones. Nothing of the other instrument is counted or drawn.
 */
export function ProgressPage() {
  const settings = useSettings()
  const simple = settings.simpleFeedback
  const instrument = activeInstrument(settings)
  const sung = instrument === 'voice'
  const voiceOn = voiceEnabled()
  const skills = skillsFor(instrument)
  const model = useLearnerModel(instrument)
  const attempts = useRecentAttempts(120, instrument)
  const tests = useTests(10, instrument)
  const milestones = useMilestones(12, instrument)
  const fileRef = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [importing, setImporting] = useState<ImportFlow<PickedBackup<File>>>({ step: 'idle' })
  const [busy, setBusy] = useState(false)
  const now = useMemo(() => Date.now(), [])

  const stats = useMemo(() => {
    if (!model || !attempts) return null
    const weeks = weeklyMinutes(attempts, now, 8)
    return {
      ...bandCounts(model, skills, now),
      weeks,
      streak: practiceStreakDays(attempts, now),
      thisWeek: weeks[weeks.length - 1]?.minutes ?? 0,
    }
  }, [model, attempts, skills, now])

  const onPin = (skillId: string | undefined) => {
    if (!model) return
    // Through the Coach, which reads the stored profile first: saving the copy held by this page would
    // write back whatever has changed since it was loaded (a finished check, the mark of a one-time data fix).
    void updatePrefs({ pinnedSkillId: skillId }, instrument)
  }

  /** Resolves to whether a file was handed over (false when the share sheet was closed). */
  const onExport = async (): Promise<boolean> => {
    const json = await exportTrainingData()
    const name = `guitar-trainer-progress-${new Date().toISOString().slice(0, 10)}.json`
    const blob = new Blob([json], { type: 'application/json' })
    // iOS (esp. installed web apps): the share sheet is the only reliable way to reach Files.
    const file = new File([blob], name, { type: 'application/json' })
    if (isIOS() && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: name })
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) throw err
        return false
      }
      return true
    }
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = name
    document.body.appendChild(a)
    a.click()
    a.remove()
    // Safari cancels the download if the URL is revoked synchronously.
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
    return true
  }

  const doImport = async ({ file, backup }: PickedBackup<File>) => {
    setBusy(true)
    try {
      // The same steps as in Settings: the songs the file names, the import, then the songs to sing for a
      // singer who has none yet. An import that takes the singer away while this page shows singing ends
      // on the singing set-up, and is said there.
      const res = await restoreAndSay(await file.text(), backup, instrument)
      setMessage(`Imported ${res.attempts} attempts and ${res.skills} skills.`)
    } catch (e) {
      setMessage(`Import failed: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
    }
  }

  // Same steps as Settings: a picked file only waits here, and the data is replaced on a yes.
  const onImport = (event: ImportEvent<PickedBackup<File>>) => {
    const next = importFlow(importing, event)
    setImporting(next.state)
    if (next.importFile) void doImport(next.importFile)
  }

  // With two instruments the question depends on what the file holds, so the file is looked at first.
  const onPicked = async (file: File | undefined) => onImport({ type: 'picked', file: await pickBackup(file, voiceOn) })

  const backUpFirst = async () => {
    setBusy(true)
    try {
      if (await onExport()) setImporting((flow) => importFlow(flow, { type: 'backedUp' }).state)
    } catch (e) {
      setMessage(`Export failed: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
    }
  }

  // This page shows one instrument, and its Reset button resets that one. (Settings has all three resets.)
  // A device without the singing side has one instrument and one reset, which clears everything as it always did.
  const resetScope = voiceOn ? instrument : undefined
  const onReset = async () => {
    if (!window.confirm(`${resetWarning(resetScope)} Reset now?`)) return
    // A reset of singing takes this page away at once (the shell opens the singing set-up): the line is said there too.
    setMessage(await resetAndSay(resetScope, instrument))
  }

  const lastTest = tests?.[0]
  // "Skill checks" or "Tests": the guitar's by the feedback setting, a singer's always the plain ones.
  const listWords = checkListWords(instrument, simple)

  return (
    <div>
      <PageHeader title="Progress" subtitle={listWords.subtitle} />
      {!model || !attempts || !stats ? (
        <p className="text-sm text-muted" role="status">
          Loading progress…
        </p>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile label="Streak" value={`${stats.streak} day${stats.streak === 1 ? '' : 's'}`} />
            <Tile label="This week" value={`${Math.round(stats.thisWeek)} min`} />
            <Tile label="Skills" value={`${stats.mastered} / ${stats.solid} / ${stats.total}`} sub={simple ? 'mastered / strong / total' : 'mastered / solid / total'} wrap={sung} />
            <Tile label={listWords.last} value={lastTest ? lastCheckDay(lastTest.at, instrument) : 'None yet'} sub={lastTest?.report.headline} wrap={sung} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted">
                <TrendingUp size={16} aria-hidden /> Minutes per week
              </h2>
              <WeeklyChart data={stats.weeks} />
            </Card>
            <Card>
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted">
                <Award size={16} aria-hidden /> {listWords.heading}
              </h2>
              {!tests ? (
                <p className="text-sm text-muted">Loading…</p>
              ) : tests.length === 0 ? (
                <p className="text-sm text-muted">{listWords.none}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {tests.map((t) => (
                    <CheckRow key={t.id ?? t.at} check={t} />
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <Card>
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted">
              <Award size={16} aria-hidden /> Milestones
            </h2>
            {milestones ? (
              <MilestoneList milestones={milestones} emptyText="Milestones appear as you improve." />
            ) : (
              <p className="text-sm text-muted">Loading…</p>
            )}
          </Card>

          <section aria-label="Skill map">
            <h2 className="mb-3 text-lg font-semibold">Skill map</h2>
            <SkillMap
              model={model}
              now={now}
              pinnedSkillId={model.profile.pinnedSkillId}
              onPin={onPin}
              seriesFor={(id) => ratingSeries(attempts, id)}
              skills={skills}
              course={courseFor(instrument)}
              scores={instrument === 'guitar' || !simple}
              // A singer's step is named as far up its ladder as the easy notes of this moment have room for:
              // the notes the Coach plans in (the starting notes of a lower voice where none are stored),
              // so the map names no step the plan never reaches.
              maxSteps={instrument === 'voice' ? voiceMaxSteps(rangeToSingIn(model.profile.voice)) : undefined}
            />
          </section>

          <Card>
            <h2 className="mb-3 text-lg font-semibold">Data</h2>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void onExport()} aria-label="Export training data as JSON">
                <Download size={16} /> Export
              </Button>
              <Button onClick={() => fileRef.current?.click()} aria-label="Import training data from JSON file">
                <Upload size={16} /> Import
              </Button>
              <Button variant="danger" onClick={() => void onReset()} aria-label={RESET_ARIA[resetScope ?? 'both']}>
                <Trash2 size={16} /> Reset
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                aria-label="Training data file"
                onChange={(e) => {
                  void onPicked(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
            </div>
            {importing.step === 'confirm' && (
              <div className="mt-3">
                <ImportConfirm
                  fileName={importing.file.file.name}
                  backup={importing.file.backup}
                  singerHere={importing.file.singerHere}
                  backedUp={importing.backedUp}
                  busy={busy}
                  onBackup={() => void backUpFirst()}
                  onConfirm={() => onImport({ type: 'confirmed' })}
                  onCancel={() => onImport({ type: 'cancelled' })}
                />
              </div>
            )}
            {message && (
              <p className="mt-3 text-sm text-muted" role="status">
                {message}
              </p>
            )}
          </Card>
        </div>
      )}
    </div>
  )
}
