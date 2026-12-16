import { Bell, Loader2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { needsHomeScreen, pushSupported, turnPushOn } from '~/features/notifications/ui/push-client'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'

/** Remembered on this device: "Later" is not asked again here. */
const DISMISSED = 'unitae.push-offer.dismissed'

function dismissed(): boolean {
  try {
    return localStorage.getItem(DISMISSED) === '1'
  } catch {
    return false
  }
}

interface PushOfferProps {
  publicKey: string | null
  /**
   * Whether the account already pushes to an Apple device: an iPhone or iPad tab then never offers the home-screen steps
   * (the home-screen app keeps its own storage, so the tab can tell neither that it is set up nor a "Later" said there).
   */
  hasDevice: boolean
}

/**
 * At the top of the bell's panel, while this browser could receive pushes and was never asked: one line to turn them on.
 * The browser's own question comes only from the click on "Turn on". On an iPhone or iPad not opened from the home
 * screen, and for an account with no Apple device yet, the line leads to the home-screen steps instead. Gone once answered,
 * or put off on this device.
 */
export function PushOffer({ publicKey, hasDevice }: PushOfferProps) {
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  /** An iPhone or iPad not opened from the home screen: the line leads to the steps on the notifications page instead. */
  const [install, setInstall] = useState(false)

  useEffect(() => {
    // An optional line: whatever this browser lacks, it is not shown, never an error in the bell.
    try {
      const steps = needsHomeScreen()
      const askable = (steps && !hasDevice) || (!steps && pushSupported() && Notification.permission === 'default')
      setShown(publicKey != null && askable && !dismissed())
      setInstall(steps)
    } catch {
      setShown(false)
    }
  }, [publicKey, hasDevice])

  if (!shown || publicKey == null) return null

  function later() {
    try {
      localStorage.setItem(DISMISSED, '1')
    } catch {
      // A private window keeps nothing: asked again next time.
    }
    setShown(false)
  }

  async function turnOn() {
    if (publicKey == null) return
    setBusy(true)
    setFailed(false)
    try {
      await turnPushOn(publicKey)
      setShown(false)
    } catch {
      // Kept on screen, saying so: the permission may be granted already, and this line would not come back.
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex items-center gap-2.5 border-b bg-sidebar py-2 pr-2 pl-4 text-sm">
      <Bell className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1 text-muted-foreground">
        {failed ? (
          <span role="alert">
            {m.push_failed()}{' '}
            <Link to="/me/notifications" className="text-brand-text underline-offset-4 hover:underline">
              {m.inbox_settings()}
            </Link>
          </span>
        ) : (
          m.push_offer()
        )}
      </span>
      {install ? (
        <Button size="sm" asChild>
          <Link to="/me/notifications">{m.push_install_how()}</Link>
        </Button>
      ) : (
        <Button size="sm" onClick={turnOn} disabled={busy}>
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          {m.push_enable()}
        </Button>
      )}
      <Button variant="ghost" size="icon-sm" onClick={later} aria-label={m.push_offer_later()}>
        <X className="size-4" aria-hidden="true" />
      </Button>
    </div>
  )
}
