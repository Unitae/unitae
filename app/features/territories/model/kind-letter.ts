/** What starts the numbers of a type's territories: one or two capitals. */
export const KIND_LETTER = /^[A-Z]{1,2}$/

const ALPHABET = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']

/**
 * The letter itself when no other type has it, else two letters that start with it: with a letter of `name` when one is
 * free, as "HO" for "Hôtels", then "HT". Null when the 27 are taken.
 */
export function freeKindLetter(wanted: string, taken: ReadonlySet<string>, name = ''): string | null {
  const first = wanted.charAt(0)
  const ofName = [...name.normalize('NFD').toUpperCase()].filter(letter => ALPHABET.includes(letter)).slice(1)
  const candidates = [wanted, ...[...ofName, ...ALPHABET].map(second => first + second)]
  return candidates.find(candidate => !taken.has(candidate)) ?? null
}
