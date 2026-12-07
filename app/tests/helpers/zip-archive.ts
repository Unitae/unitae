// Edits to a real zip's headers, for tests of how an archive that lies about its sizes or its entry count is read.
// Only the header fields change: the compressed data stays as JSZip wrote it.

const LOCAL_HEADER = 0x04034b50
const CENTRAL_HEADER = 0x02014b50

/** Declares `size` as the uncompressed size of every entry, in both its local header and the central directory. */
export function declareUncompressedSize(archive: Buffer, size: number): Buffer {
  const copy = Buffer.from(archive)
  for (let at = 0; at + 30 <= copy.length; at++) {
    const signature = copy.readUInt32LE(at)
    if (signature === LOCAL_HEADER) copy.writeUInt32LE(size, at + 22)
    if (signature === CENTRAL_HEADER) copy.writeUInt32LE(size, at + 24)
  }
  return copy
}

/** Rewrites the entry count the end-of-central-directory record states, on disk and in total. */
export function declareEntryCount(archive: Buffer, count: number): Buffer {
  const copy = Buffer.from(archive)
  const end = copy.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (end < 0) throw new Error('no end of central directory record')
  copy.writeUInt16LE(count, end + 8)
  copy.writeUInt16LE(count, end + 10)
  return copy
}
