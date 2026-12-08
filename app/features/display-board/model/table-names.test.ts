import { describe, expect, it } from 'vitest'
import { type TableNamePerson, tableNameTexts } from '~/features/display-board/model/table-names'

function person(
  memberId: number,
  firstname: string | null,
  lastname: string | null,
  anonymizedAt: Date | null = null,
): TableNamePerson {
  return { memberId, firstname, lastname, anonymizedAt }
}

describe('tableNameTexts', () => {
  it('writes « Prénom N. » for a person', () => {
    const names = tableNameTexts([person(1, 'Élodie', 'Ruiz')])
    expect(names.get('m1')).toBe('Élodie R.')
  })

  it('writes both namesakes in full when they share a first name and an initial', () => {
    const names = tableNameTexts([
      person(1, 'Anna', 'Martin'),
      person(2, 'Anna', 'Moreau'),
      person(3, 'Anna', 'Dupont'),
    ])
    expect(names.get('m1')).toBe('Anna MARTIN')
    expect(names.get('m2')).toBe('Anna MOREAU')
    expect(names.get('m3')).toBe('Anna D.')
  })

  it('keeps a first name sharing no initial short', () => {
    const names = tableNameTexts([person(1, 'Anna', 'Martin'), person(2, 'Anna', 'Dupont')])
    expect(names.get('m1')).toBe('Anna M.')
    expect(names.get('m2')).toBe('Anna D.')
  })

  it('reads an anonymized person and a person with no name as the board does', () => {
    const names = tableNameTexts([person(1, 'Anna', 'Martin', new Date()), person(2, null, null)])
    expect(names.get('m1')).toBe('Utilisateur anonymisé')
    expect(names.get('m2')).toBe('—')
  })

  it('reads a person with a last name only as the last name, in capitals', () => {
    expect(tableNameTexts([person(1, null, 'Martin')]).get('m1')).toBe('MARTIN')
  })
})
