import { Callout, Panel, SectionHeading } from '@unitae/ui'
import { Laptop, Loader2, Smartphone } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useFetcher, useRevalidator } from 'react-router'
import type { PushDeviceView } from '~/features/notifications/model/push-device'
import {
  currentSubscription,
  DEVICES_PATH,
  endpointHashOf,
  type PushState,
  pushStateOf,
  saveDevice,
  turnPushOff,
  turnPushOn,
} from '~/features/notifications/ui/push-client'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { Button } from '~/shared/ui/button'
import { SettingRow } from '~/shared/ui/SettingRow'

const BROWSERS: Record<string, string> = {
  chrome: 'Chrome',
  edge: 'Edge',
  firefox: 'Firefox',
  safari: 'Safari',
  samsung: 'Samsung Internet',
}
const SYSTEMS: Record<string, string> = {
  macos: 'macOS',
  windows: 'Windows',
  android: 'Android',
  iphone: 'iPhone',
  ipad: 'iPad',
  linux: 'Linux',
}
const PHONES = new Set(['iphone', 'android'])

/** « Chrome sur macOS »: a device as its reader knows it. */
export function deviceLabel(device: Pick<PushDeviceView, 'browser' | 'os'>): string {
  return m.push_device_label({
    browser: BROWSERS[device.browser] ?? m.push_browser_other(),
    os: SYSTEMS[device.os] ?? m.push_os_other(),
  })
}

interface PushDevicesProps {
  devices: PushDeviceView[]
  /** The instance's public key; null when push cannot be set up on this instance. */
  publicKey: string | null
}

/**
 * « Cet appareil » and « Vos appareils » on the notifications page. What this browser can do is read once the page has
 * loaded: the server cannot know it. A browser subscribed but missing from the list (moved from another account, or
 * removed) is saved again, silently.
 */
export function PushDevices({ devices, publicKey }: PushDevicesProps) {
  const [state, setState] = useState<PushState | 'reading'>('reading')
  const [current, setCurrent] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const revalidator = useRevalidator()
  const listed = devices.map(device => device.endpointHash).join(',')

  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when the list changes, not on each render
  useEffect(() => {
    let live = true
    ;(async () => {
      const read = publicKey == null ? 'unsupported' : await pushStateOf()
      const subscription = read === 'on' ? await currentSubscription() : null
      const hash = subscription == null ? null : await endpointHashOf(subscription)
      if (!live) return
      setState(read)
      setCurrent(hash)
      if (subscription != null && hash != null && publicKey != null && !listed.split(',').includes(hash)) {
        await saveDevice(subscription, publicKey).catch(() => {})
        if (live) revalidator.revalidate()
      }
    })()
    return () => {
      live = false
    }
  }, [listed, publicKey])

  async function turnOn() {
    if (publicKey == null) return
    setBusy(true)
    setFailed(false)
    try {
      setState(await turnPushOn(publicKey))
      revalidator.revalidate()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  async function turnOff() {
    setBusy(true)
    await turnPushOff().catch(() => {})
    setState('off')
    setCurrent(null)
    setBusy(false)
    revalidator.revalidate()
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

interface ThisDeviceProps {
  state: PushState | 'reading'
  busy: boolean
  failed: boolean
  onTurnOn: () => void
  onTurnOff: () => void
}

function ThisDevice({ state, busy, failed, onTurnOn, onTurnOff }: ThisDeviceProps) {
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
          <Callout tone="danger" role="alert" title={m.push_failed()} />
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
  const fetcher = useFetcher()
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
        <fetcher.Form method="post" action={DEVICES_PATH}>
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
