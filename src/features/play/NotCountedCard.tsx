import type { ReactNode } from 'react'
import { Button } from '../../components/ui'
import type { InstrumentId } from '../../training/types'
import { notCountedCopy, type RunVerdict } from './runVerdict'

/**
 * How a card lies over the player: the box that fills the lane area, and the card in it.
 *
 * `scrolls`: the card is centred by its own margins, not by the box around it, so a card taller than
 * the box starts at the top and can be scrolled. The block runner's cards are built this way
 * (BlockRunner.tsx).
 *
 * `centred`: centred by the box (`items-center`), as every card over the player used to be. A card
 * taller than the box then sticks out equally above and below, and what is above can never be scrolled
 * to. On a phone held sideways the lane area is some 210 to 230 px high and a lesson's result card
 * 302: the first line of the result was cut in half, with no way to reach it.
 */
const OVERLAY = {
  scrolls: {
    box: 'absolute inset-0 flex overflow-y-auto bg-bg/85 p-4',
    card: 'm-auto w-full max-w-md rounded-2xl border border-line bg-panel p-5 text-center shadow-xl sm:p-6',
  },
  centred: {
    box: 'absolute inset-0 flex items-center justify-center overflow-y-auto bg-bg/85 p-4',
    card: 'w-full max-w-md rounded-2xl border border-line bg-panel p-5 text-center shadow-xl sm:p-6',
  },
} as const

/**
 * A card over the player, in the middle of the lane area. Taller than that area, it starts at the top
 * and can be scrolled (`OVERLAY.scrolls`): what a singer's cards are.
 *
 * `centredByBox` is the card as it always was, and is what a guitarist's cards ask for. Mended, they
 * would move on a phone held sideways (a lesson's card by 8.5 px at 667x375, where none of it was cut
 * off; by more where it was), and nothing a guitarist sees moves with the singing side. Where a card
 * fits with room to spare the two lie in the same place, to the pixel.
 */
export function PlayerOverlay({ testId, verdict, centredByBox = false, children }: { testId: string; verdict?: string; centredByBox?: boolean; children?: ReactNode }) {
  const look = centredByBox ? OVERLAY.centred : OVERLAY.scrolls
  return (
    <div className={look.box} data-testid={testId} data-verdict={verdict}>
      <div className={look.card}>{children}</div>
    </div>
  )
}

/**
 * Shown over the player instead of a result when a run cannot count (see `runVerdict`). The words are
 * the guitar's unless the screen says the run was sung (`instrument="voice"`), and so is the way the
 * card lies over the player (see `PlayerOverlay`).
 */
export function NotCountedCard({
  verdict,
  onRetry,
  instrument = 'guitar',
  children,
}: {
  verdict: Exclude<RunVerdict, 'counted'>
  onRetry: () => void
  instrument?: InstrumentId
  children?: ReactNode
}) {
  const copy = notCountedCopy(verdict, instrument)
  return (
    <PlayerOverlay testId="no-score" verdict={verdict} centredByBox={instrument !== 'voice'}>
      <h2 className="text-lg font-semibold">{copy.title}</h2>
      <p className="mt-2 text-sm text-muted">{copy.body}</p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <Button variant="primary" onClick={onRetry} data-testid="no-score-retry">
          Try again
        </Button>
        {children}
      </div>
    </PlayerOverlay>
  )
}
