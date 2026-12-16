/** The browser of a device, as its push subscription came from it. */
export type PushBrowser = 'chrome' | 'edge' | 'firefox' | 'safari' | 'samsung' | 'other'
/** The system it runs on. */
export type PushSystem = 'macos' | 'windows' | 'android' | 'iphone' | 'ipad' | 'linux' | 'other'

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

/** Which browser and system a device is, read from its user agent, to name it on « Vos appareils ». */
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
  browser: string
  os: string
  /** Compared with the page's own browser, to mark « Cet appareil ». */
  endpointHash: string
  createdAt: string
  lastPushAt: string | null
}
