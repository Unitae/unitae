import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { PbfWriter } from 'pbf'

/** The side of a made-up tile, in its own units. */
export const EXTENT = 4096
export const LINE = 2
export const POLYGON = 3

export interface Feature {
  layer: string
  type: number
  properties: Record<string, string | boolean>
  points: [number, number][]
}

const zigzag = (n: number) => (n << 1) ^ (n >> 31)

/** A made-up vector tile, written as the format's specification says. */
export async function tileOf(features: Feature[]) {
  const tile = new PbfWriter()
  for (const name of new Set(features.map(feature => feature.layer))) {
    const mine = features.filter(feature => feature.layer === name)
    const pairs = mine.flatMap(feature => Object.entries(feature.properties))
    tile.writeMessage(
      3,
      (_, layer) => {
        layer.writeVarintField(15, 2)
        layer.writeStringField(1, name)
        let tag = 0
        for (const { type, properties, points } of mine) {
          const tags = Object.keys(properties).flatMap(() => [tag, tag++])
          let last = [0, 0]
          const moves = points.map(([x, y]) => {
            const move = [zigzag(x - last[0]), zigzag(y - last[1])]
            last = [x, y]
            return move
          })
          const geometry = [9, ...moves[0], ((moves.length - 1) << 3) | 2, ...moves.slice(1).flat()]
          layer.writeMessage(
            2,
            (__, feature) => {
              feature.writePackedVarint(2, tags)
              feature.writeVarintField(3, type)
              feature.writePackedVarint(4, type === POLYGON ? [...geometry, 15] : geometry)
            },
            null,
          )
        }
        for (const [key] of pairs) layer.writeStringField(3, key)
        for (const [, value] of pairs)
          layer.writeMessage(
            4,
            (__, v) => (typeof value === 'string' ? v.writeStringField(1, value) : v.writeBooleanField(7, value)),
            null,
          )
        layer.writeVarintField(5, EXTENT)
      },
      null,
    )
  }
  return { data: new Uint8Array(await promisify(gzip)(tile.finish())), encoding: 'gzip' as const }
}
