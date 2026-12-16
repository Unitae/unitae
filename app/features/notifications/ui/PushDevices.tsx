import { Callout, Panel, SectionHeading } from '@unitae/ui'
import { Laptop, Loader2, Smartphone } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useFetcher, useRevalidator } from 'react-router'
import type { PushBrowser, PushDeviceView, PushSystem } from '~/features/notifications/model/push-device'
import {
  currentSubscription,
  DEVICES_PATH,
  DeviceRefused,
  endpointHashOf,
  type PushState,
  pushStateOf,
  sameKey,
  subscribed,
  turnPushOff,
  turnPushOn,
} from '~/features/notifications/ui/push-client'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { Button } from '~/shared/ui/button'
import { SettingRow } from '~/shared/ui/SettingRow'

const BROWSERS: Record<Exclude<PushBrowser, 'other'>, string> = {
  chrome: 'Chrome',
  edge: 'Edge',
  firefox: 'Firefox',
  safari: 'Safari',
  samsung: 'Samsung Internet',
}
const SYSTEMS: Record<Exclude<PushSystem, 'other'>, string> = {
  macos: 'macOS',
  windows: 'Windows',
  android: 'Android',
  iphone: 'iPhone',
  ipad: 'iPad',
  linux: 'Linux',
}
const PHONES: ReadonlySet<PushSystem> = new Set(['iphone', 'android'])

/** "Chrome on macOS": a device as its reader knows it. */
export function deviceLabel(device: Pick<PushDeviceView, 'browser' | 'os'>): string {
  return m.push_device_label({
    browser: device.browser === 'other' ? m.push_browser_other() : BROWSERS[device.browser],
    os: device.os === 'other' ? m.push_os_other() : SYSTEMS[device.os],
  })
}

interface PushDevicesProps {
  devices: PushDeviceView[]
  /** The instance's public key; null when push cannot be set up on this instance. */
  publicKey: string | null
}

/**
 * "This device" and "Your devices" on the notifications page. What this browser can do is read once the page has
 * loaded: the server cannot know it. A browser subscribed but missing from the list (moved from another account, removed,
 * or forgotten after the instance's keys changed) is saved again, subscribing afresh when its keys are not the
 * instance's.
 */
export function PushDevices({ devices, publicKey }: PushDevicesProps) {
  const [state, setState] = useState<PushState | 'reading'>('reading')
  const [current, setCurrent] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** What went wrong last, said under "This device"; null when nothing did. */
  const [failed, setFailed] = useState<string | null>(null)
  const revalidator = useRevalidator()
  const listed = devices.map(device => device.endpointHash).join(',')

  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when the list changes, not on each render
  useEffect(() => {
    let live = true
    ;(async () => {
      if (publicKey == null) return setState('unavailable')
      const read = await pushStateOf()
      let subscription = read === 'on' ? await currentSubscription() : null
      let hash = subscription == null ? null : await endpointHashOf(subscription)
      if (!live) return
      setState(read)
      setCurrent(hash)
      if (subscription == null || hash == null) return
      if (listed.split(',').includes(hash) && sameKey(subscription, publicKey)) return
      subscription = await subscribed(publicKey)
      hash = await endpointHashOf(subscription)
      if (!live) return
      setCurrent(hash)
      revalidator.revalidate()
    })().catch(error => {
      // A browser whose service workers are turned off, or a refused save: said, never left reading.
      if (!live) return
      setState(current => (current === 'reading' ? 'off' : current))
      setFailed(reasonOf(error))
    })
    return () => {
      live = false
    }
  }, [listed, publicKey])

  async function turnOn() {
    if (publicKey == null) return
    setBusy(true)
    setFailed(null)
    try {
      setState(await turnPushOn(publicKey))
      revalidator.revalidate()
    } catch (error) {
      setFailed(reasonOf(error))
    } finally {
      setBusy(false)
    }
  }

  async function turnOff() {
    setBusy(true)
    setFailed(null)
    try {
      await turnPushOff()
      setState('off')
      setCurrent(null)
      revalidator.revalidate()
    } catch {
      setFailed(m.push_off_failed())
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <section aria-labelledby="push-this-device" className="flex flex-col gap-2.5">
        <SectionHeading id="push-this-device" title={m.push_this_device()} />
        <ThisDevice state={state} busy={busy} failed={failed} onTurnOn={turnOn} onTurnOff={turnOff} />
      </section>
      <section aria-labelledby="push-devices" className="flex flex-col gap-2.5">
        <SectionHeading id="push-devices" title={m.push_devices()} />
        <Panel>
          {devices.length === 0 ? (
            <p className="px-4.5 py-3.5 text-faint text-sm">{m.push_devices_empty()}</p>
          ) : (
            devices.map(device => (
              <DeviceRow
                key={device.id}
                device={device}
                current={device.endpointHash === current}
                onRemoveCurrent={turnOff}
              />
            ))
          )}
        </Panel>
        <p className="text-faint text-sm leading-relaxed">{m.push_devices_note()}</p>
      </section>
    </>
  )
}

/** What to say of a failure: the server's reason when it gave one (a push service it does not know), else try again. */
function reasonOf(error: unknown): string {
  return error instanceof DeviceRefused && error.reason ? error.reason : m.push_failed()
}

interface ThisDeviceProps {
  state: PushState | 'reading'
  busy: boolean
  failed: string | null
  onTurnOn: () => void
  onTurnOff: () => void
}

function ThisDevice({ state, busy, failed, onTurnOn, onTurnOff }: ThisDeviceProps) {
  if (state === 'unavailable') {
    return <Callout tone="neutral" title={m.push_unavailable()} />
  }
  if (state === 'install') return <HomeScreenSteps />
  if (state === 'unsupported') {
    return (
      <Callout tone="neutral" title={m.push_unsupported_title()}>
        {m.push_unsupported_body()}
      </Callout>
    )
  }
  if (state === 'blocked') {
    return (
      <Callout tone="danger" role="alert" title={m.push_blocked_title()}>
        {m.push_blocked_body()}
      </Callout>
    )
  }
  return (
    <Panel>
      <SettingRow
        icon={Laptop}
        title={state === 'on' ? m.push_on() : m.push_enable_title()}
        description={state === 'on' ? undefined : m.push_enable_body()}
      >
        {state === 'on' ? (
          <Button variant="outline" onClick={onTurnOff} disabled={busy}>
            {m.push_disable()}
          </Button>
        ) : (
          <Button onClick={onTurnOn} disabled={busy || state === 'reading'}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            {m.push_enable()}
          </Button>
        )}
      </SettingRow>
      {failed && (
        <div className="border-t px-4.5 py-3">
          <Callout tone="danger" role="alert" title={failed} />
        </div>
      )}
    </Panel>
  )
}

interface DeviceRowProps {
  device: PushDeviceView
  current: boolean
  /** This browser: removed by turning it off, or it would save itself again. */
  onRemoveCurrent: () => void
}

function DeviceRow({ device, current, onRemoveCurrent }: DeviceRowProps) {
  const fetcher = useFetcher<{ ok: boolean }>()
  const since = new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'long', year: 'numeric' }).format(
    new Date(device.createdAt),
  )
  return (
    <SettingRow
      icon={PHONES.has(device.os) ? Smartphone : Laptop}
      title={deviceLabel(device)}
      status={current ? <span className="text-faint text-xs">· {m.push_this_device()}</span> : undefined}
      description={m.push_device_since({ date: since })}
    >
      {current ? (
        <Button variant="ghost" onClick={onRemoveCurrent}>
          {m.push_device_remove()}
        </Button>
      ) : (
        <fetcher.Form method="post" action={DEVICES_PATH} className="flex items-center gap-2">
          {fetcher.state === 'idle' && fetcher.data?.ok === false && (
            <span role="alert" className="text-danger-text text-sm">
              {m.push_remove_failed()}
            </span>
          )}
          <input type="hidden" name="intent" value="remove" />
          <input type="hidden" name="id" value={device.id} />
          <Button type="submit" variant="ghost" disabled={fetcher.state !== 'idle'}>
            {m.push_device_remove()}
          </Button>
        </fetcher.Form>
      )}
    </SettingRow>
  )
}

/** On an iPhone or iPad not opened from the home screen: what to do once, before push can be turned on there. */
function HomeScreenSteps() {
  const [open, setOpen] = useState(false)
  return (
    <Panel>
      <SettingRow icon={Smartphone} title={m.push_install_title()} description={m.push_install_body()}>
        <Button
          variant="outline"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls="push-install-steps"
        >
          {m.push_install_how()}
        </Button>
      </SettingRow>
      {open && (
        <div id="push-install-steps" className="border-t px-4.5 py-3.5 text-sm">
          <ol className="flex list-decimal flex-col gap-2 pl-5 leading-relaxed">
            <li>{m.push_install_step_share()}</li>
            <li>{m.push_install_step_add()}</li>
            <li>{m.push_install_step_open()}</li>
          </ol>
          <p className="mt-2.5 text-faint">{m.push_install_note()}</p>
        </div>
      )}
    </Panel>
  )
}
