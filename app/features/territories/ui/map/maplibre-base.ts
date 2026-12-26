import 'maplibre-gl/dist/maplibre-gl.css'

import { mapStyle } from '@unitae/tokens/map-style'
import { type StyleSpecification, setWorkerUrl } from 'maplibre-gl'
import maplibreWorker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { useMemo } from 'react'

import { getLocale } from '~/i18n/paraglide/runtime'
import { useDarkMode } from '~/shared/ui/hooks/use-dark-mode'

// What the territory maps on MapLibre share: the worker, our quiet base (`@unitae/tokens/map-style`) with tiles and
// glyphs served by the instance. Imported only by the maps' own chunks, which run in the browser alone.

// MapLibre finds its worker next to its own module; bundled, it no longer is. The bundler hands the worker's address.
setWorkerUrl(maplibreWorker)

const GLYPHS = '/map-fonts/{fontstack}/{range}.pbf'

/** MapLibre wants full addresses; the app gives paths on its own origin. */
const absolute = (path: string) =>
  new URL(path, window.location.origin).href.replaceAll('%7B', '{').replaceAll('%7D', '}')

/** The base map's style, light or dark as the page is drawn, its labels in the reader's language. */
export function useBaseStyle(tiles: string): StyleSpecification {
  const dark = useDarkMode()
  return useMemo(
    () =>
      mapStyle({
        mode: dark ? 'dark' : 'light',
        tiles: absolute(tiles),
        glyphs: absolute(GLYPHS),
        lang: getLocale(),
      }) as StyleSpecification,
    [dark, tiles],
  )
}
