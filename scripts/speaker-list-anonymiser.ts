// Turns the text of a real external speakers list into a look-alike: every name, place, phone, e-mail and postcode
// becomes an invented value of the same shape, while the words a list is read by (labels, roles, letter phrases),
// talk numbers, dates and the layout stay as they were. The same value always gets the same replacement within one
// list, so the expected read, written against the real list, is anonymised with the same table. The replacements are
// derived from a secret salt: without it they cannot be traced back.
import { createHmac } from 'node:crypto'

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/y
const PHONE = /(?:\+\d{2,3}[\s.-]?(?:\(0\))?\s?[1-9]|0[1-9])(?:[\s.-]?\d{2}){4}/y
/** A phone missing a digit (« 7.11.22.33.02 », its 0 drawn rather than written): still someone's number. */
const PHONE_FRAGMENT = /\d{1,2}(?:\.\d{2}){3,4}(?!\d)/y
const WORD = /\p{Lu}+(?=\p{Lu}\p{Ll})|\p{Lu}?\p{Ll}+|\p{Lu}+/uy
const LONG_NUMBER = /\d{5,}/y
/** A word written letter by letter (« V e r n a y »): read as the word it spells. */
const SPACED_LETTERS = /(?<!\p{L})(?:\p{L} ){2,}\p{L}(?!\p{L})/gu
const SPACE = / /g
const DIACRITICS = /\p{M}/gu
const NON_DIGITS = /\D/g
const DIGIT = /\d/g
const NON_LETTERS = /[^\p{L}]+/u
const FRENCH_PREFIX = /^33(?=\d{9}$)/

/** Words kept as they are, compared without case or accents: what a list is read by, never who or where. */
const KEEP_WORDS = new Set(
  `a afin al allee amities amitie amour anciens assemblee au aussi aux av avance avec avenue bd beaucoup bien bonjour
  boulevard ce ces cher chere chers chemin ci cliquez college collaboration congregation contact contacts coordinateur
  coordinatrice cordialement courriel d dans de des dessous discours domicile du e echange email en et exterieur
  exterieure exterieurs exterieures fixe fr frere freres fraternel fraternelle fraternellement fraternelles heureux ici
  impasse je joint jointe jour l la le les liste lieu locale m mail messagerie merci mise mme mobile mon mr n nom nos
  notre nous numero numeros o objet orateur orateurs place plan plans pour prenom prepose programmation programme
  public publics publique publiques recevez responsable route royaume rue salle salutations sincerement sur tel
  telephone temoins jehovah vos votre veuillez visiteurs voici vous dit portable phone name talks coordinator
  responsible speakers speaker congregation list our your janvier fevrier mars avril mai juin juillet aout septembre
  octobre novembre decembre lundi mardi mercredi jeudi vendredi samedi dimanche`.split(/\s+/),
)

/** Mail providers kept: they say nothing of a person. Any other domain becomes `exemple.fr`. */
const KEEP_DOMAINS = new Set([
  'jwpub.org',
  'gmail.com',
  'orange.fr',
  'free.fr',
  'live.fr',
  'neuf.fr',
  'sfr.fr',
  'hotmail.fr',
  'hotmail.com',
  'outlook.fr',
  'outlook.com',
  'laposte.net',
  'yahoo.fr',
  'wanadoo.fr',
  'icloud.com',
])

const CONSONANTS = 'bdfgklmnprstvz'
const VOWELS = 'aeiou'

export const foldWord = (word: string) => word.normalize('NFD').replace(DIACRITICS, '').toLowerCase()
const phoneDigits = (phone: string) => phone.replace(NON_DIGITS, '').replace(FRENCH_PREFIX, '0')

export interface Anonymiser {
  /** The text with every personal value replaced, separators and kept words untouched. */
  text(value: string): string
  /** The values replaced so far: folded words of three letters or more, e-mail local parts, phone digits. */
  secrets(): { words: string[]; emails: string[]; phones: string[] }
}

export function createAnonymiser(salt: string): Anonymiser {
  const hash = (kind: string, value: string, attempt = 0) =>
    createHmac('sha256', salt).update(`${kind}\u0000${value}\u0000${attempt}`).digest()
  const words = new Map<string, string>()
  const usedWords = new Set<string>()
  const emails = new Map<string, string>()
  const secretPhones = new Set<string>()

  function inventWord(folded: string): string {
    for (let attempt = 0; ; attempt += 1) {
      const bytes = hash('word', folded, attempt)
      const syllables = 2 + ((bytes[0] ?? 0) % 2)
      let word = ''
      for (let index = 0; index < syllables; index += 1) {
        word += CONSONANTS[(bytes[1 + index * 2] ?? 0) % CONSONANTS.length]
        word += VOWELS[(bytes[2 + index * 2] ?? 0) % VOWELS.length]
      }
      word += CONSONANTS[(bytes[9] ?? 0) % CONSONANTS.length]
      if (!usedWords.has(word) && !KEEP_WORDS.has(word)) {
        usedWords.add(word)
        return word
      }
    }
  }

  /** `spelled`: a word written letter by letter, replaced unless kept whatever its case. */
  function word(original: string, spelled = false): string {
    const folded = foldWord(original)
    if (KEEP_WORDS.has(folded)) return original
    if (!spelled && (original.length === 1 || original === original.toLowerCase())) return original
    let fake = words.get(folded)
    if (fake == null) {
      fake = inventWord(folded)
      words.set(folded, fake)
    }
    if (original === original.toUpperCase()) return fake.toUpperCase()
    return fake.charAt(0).toUpperCase() + fake.slice(1)
  }

  function email(original: string): string {
    const key = original.toLowerCase()
    const known = emails.get(key)
    if (known) return known
    const [, domain = ''] = key.split('@')
    const bytes = hash('email', key)
    const fake = `${inventWord(`@${key}`)}${(bytes[0] ?? 0) % 100}@${KEEP_DOMAINS.has(domain) ? domain : 'exemple.fr'}`
    emails.set(key, fake)
    return fake
  }

  /** The same number in any format gets the same digits; the prefix (0X, +33 X) and the separators stay. */
  function phone(original: string): string {
    const normalised = phoneDigits(original)
    secretPhones.add(normalised)
    const bytes = hash('phone', normalised)
    const fakeNormalised = normalised.slice(0, 2) + [...bytes.subarray(0, 8)].map(byte => byte % 10).join('')
    const originalDigits = original.replace(NON_DIGITS, '')
    const fakeDigits =
      originalDigits.length === 11 && originalDigits.startsWith('33')
        ? `33${fakeNormalised.slice(1)}`
        : fakeNormalised.padEnd(originalDigits.length, '0')
    let index = 0
    return original.replace(DIGIT, () => fakeDigits[index++] ?? '0')
  }

  function longNumber(original: string): string {
    const bytes = hash('number', original)
    return [...bytes.subarray(0, original.length)].map(byte => byte % 10).join('')
  }

  return {
    text(raw) {
      const value = raw.replace(SPACED_LETTERS, run => [...word(run.replace(SPACE, ''), true)].join(' '))
      let out = ''
      let at = 0
      while (at < value.length) {
        let replaced = false
        for (const [pattern, replace] of [
          [EMAIL, email],
          [PHONE, phone],
          [PHONE_FRAGMENT, phone],
          [WORD, word],
          [LONG_NUMBER, longNumber],
        ] as const) {
          pattern.lastIndex = at
          const match = pattern.exec(value)
          if (match) {
            out += replace(match[0])
            at = pattern.lastIndex
            replaced = true
            break
          }
        }
        if (!replaced) {
          out += value[at]
          at += 1
        }
      }
      return out
    },
    secrets() {
      return {
        words: [...words.keys()].filter(each => each.length >= 3),
        emails: [...emails.keys()].map(each => each.split('@')[0] ?? ''),
        phones: [...secretPhones],
      }
    },
  }
}

/** The secrets still readable in an anonymised text: whole words, e-mail local parts, phone digits. */
export function findLeaks(text: string, secrets: ReturnType<Anonymiser['secrets']>): string[] {
  const folded = foldWord(text)
  const wordsIn = new Set(folded.split(NON_LETTERS))
  const spelled = (folded.match(SPACED_LETTERS) ?? []).map(run => run.replace(SPACE, ''))
  const digitsIn = text.replace(NON_DIGITS, '')
  return [
    ...secrets.words.filter(each => wordsIn.has(each) || spelled.some(run => run.includes(each))),
    ...secrets.emails.filter(each => each.length >= 3 && folded.includes(`${foldWord(each)}@`)),
    ...secrets.phones.filter(each => digitsIn.includes(each.slice(1))),
  ]
}
