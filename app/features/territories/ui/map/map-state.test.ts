import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { baseMapFailed, type MapState, mapStateAfter } from './map-state'

describe('mapStateAfter', () => {
  it('turns ready once the map has drawn', () => {
    expect(mapStateAfter('loading', 'ready')).toBe('ready')
  })

  it('turns failed when a base tile fails', () => {
    expect(mapStateAfter('loading', 'failed')).toBe('failed')
    expect(mapStateAfter('ready', 'failed')).toBe('failed')
  })

  it('stays failed when the map goes idle after the tiles failed on first load', () => {
    // MapLibre reports the tile errors first, then goes idle: idle must not hide the failure.
    let state: MapState = 'loading'
    state = mapStateAfter(state, 'failed')
    state = mapStateAfter(state, 'ready')
    expect(state).toBe('failed')
  })

  it('starts over on retry', () => {
    expect(mapStateAfter('failed', 'retry')).toBe('loading')
  })
})

describe('baseMapFailed', () => {
  const error = (message: string, more: { status?: number; url?: string } = {}) =>
    Object.assign(new Error(message), more)
  const tile = 'https://unitae.example.test/map/tiles/14/8411/5846.mvt'
  const workerFailed = 'Worker failed to load. Check that the worker URL is correct.'

  it('is a tile the instance could not serve, or that never arrived', () => {
    expect(baseMapFailed(error('Internal Server Error', { status: 500, url: tile }))).toBe(true)
    expect(baseMapFailed(error('Failed to fetch', { status: 0, url: tile }))).toBe(true)
    expect(baseMapFailed(error('Failed to fetch', { url: tile }))).toBe(true)
  })

  it('is MapLibre’s worker failing to load, which leaves the map undrawn without a word about a tile', () => {
    expect(baseMapFailed(error(workerFailed))).toBe(true)
  })

  // Nothing but its words tells that error apart: a new version that changes them must be noticed here.
  it('knows the words of the installed MapLibre', () => {
    const library = readFileSync('node_modules/maplibre-gl/dist/maplibre-gl.mjs', 'utf8')
    expect(library).toContain(workerFailed)
  })

  it('is neither a tile outside the area nor a missing glyph', () => {
    expect(baseMapFailed(error('Not Found', { status: 404, url: tile }))).toBe(false)
    expect(
      baseMapFailed(
        error('Internal Server Error', { status: 500, url: 'https://unitae.example.test/map-fonts/a.pbf' }),
      ),
    ).toBe(false)
  })
})
