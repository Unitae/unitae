/** The browser of a device, as its push subscription came from it. */
export type PushBrowser = 'chrome' | 'edge' | 'firefox' | 'safari' | 'samsung' | 'other'
/** The system it runs on. */
export type PushSystem = 'macos' | 'windows' | 'android' | 'iphone' | 'ipad' | 'linux' | 'other'

const KNOWN_BROWSERS: readonly PushBrowser[] = ['chrome', 'edge', 'firefox', 'safari', 'samsung', 'other']
const KNOWN_SYSTEMS: readonly PushSystem[] = ['macos', 'windows', 'android', 'iphone', 'ipad', 'linux', 'other']

/** A stored browser name as one of those named; `other` for one unknown (stored by a later version). */
export function browserOf(stored: string): PushBrowser {
  return (KNOWN_BROWSERS as readonly string[]).includes(stored) ? (stored as PushBrowser) : 'other'
}

/** A stored system name as one of those named; `other` for one unknown. */
export function systemOf(stored: string): PushSystem {
  return (KNOWN_SYSTEMS as readonly string[]).includes(stored) ? (stored as PushSystem) : 'other'
}

const BROWSERS: [RegExp, PushBrowser][] = [
  [/SamsungBrowser\//, 'samsung'],
  [/Edg(A|iOS)?\//, 'edge'],
  [/(Firefox|FxiOS)\//, 'firefox'],
  [/(Chrome|CriOS)\//, 'chrome'],
  [/Safari\//, 'safari'],
]
const SYSTEMS: [RegExp, PushSystem][] = [
  [/iPhone/, 'iphone'],
  [/iPad/, 'ipad'],
  [/Android/, 'android'],
  [/Windows/, 'windows'],
  [/Mac OS X|Macintosh/, 'macos'],
  [/Linux/, 'linux'],
]

/** Which browser and system a device is, read from its user agent, to name it on "Your devices". */
export function deviceOf(userAgent: string | null | undefined): { browser: PushBrowser; os: PushSystem } {
  const agent = userAgent ?? ''
  return {
    browser: BROWSERS.find(([pattern]) => pattern.test(agent))?.[1] ?? 'other',
    os: SYSTEMS.find(([pattern]) => pattern.test(agent))?.[1] ?? 'other',
  }
}

/** One of the reader's devices, as "Your devices" lists it. */
export interface PushDeviceView {
  id: number
  browser: PushBrowser
  os: PushSystem
  /** Compared with the page's own browser, to mark "This device". */
  endpointHash: string
  createdAt: string
  lastPushAt: string | null
}

/** What a push says instead of its title when its account hides details ("Unitae"): pushes and the page's preview. */
export const HIDDEN_PUSH_TITLE = 'Unitae'
