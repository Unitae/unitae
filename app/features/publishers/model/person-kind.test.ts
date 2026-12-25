import { describe, expect, it } from 'vitest'

import { personKindChoices, personKindOf, personKindRefusal } from './person-kind'

const BAPTISM = new Date('2015-06-20')
const plain = { isHelder: false, isServant: false, isAnointed: false }
const student = { ...plain, isPublisher: false, baptismDate: null }
const unbaptized = { ...plain, isPublisher: true, baptismDate: null }
const baptized = { ...plain, isPublisher: true, baptismDate: BAPTISM }

describe('personKindOf', () => {
  it('reads the kind from the publisher flag and the baptism date', () => {
    expect(personKindOf(student)).toBe('student')
    expect(personKindOf(unbaptized)).toBe('unbaptized')
    expect(personKindOf(baptized)).toBe('baptized')
  })
})

describe('personKindChoices', () => {
  it('offers every kind to a student and to an unbaptized publisher', () => {
    expect(personKindChoices('student', true)).toEqual(['student', 'unbaptized', 'baptized'])
    expect(personKindChoices('unbaptized', true)).toEqual(['student', 'unbaptized', 'baptized'])
  })

  it('never offers student to a baptized publisher', () => {
    expect(personKindChoices('baptized', true)).toEqual(['unbaptized', 'baptized'])
  })

  it('keeps students and publishers apart without the right to change a status', () => {
    expect(personKindChoices('student', false)).toEqual(['student'])
    expect(personKindChoices('unbaptized', false)).toEqual(['unbaptized', 'baptized'])
  })
})

describe('personKindRefusal', () => {
  it('lets a student become a publisher, and a publisher be baptized', () => {
    expect(personKindRefusal(student, 'unbaptized', false)).toBeNull()
    expect(personKindRefusal(student, 'baptized', false)).toBeNull()
    expect(personKindRefusal(unbaptized, 'baptized', false)).toBeNull()
  })

  it('lets an unbaptized publisher become a student', () => {
    expect(personKindRefusal(unbaptized, 'student', false)).toBeNull()
  })

  it('refuses a baptized publisher as a student', () => {
    expect(personKindRefusal(baptized, 'student', false)).toBe('baptized-to-student')
  })

  it('corrects a baptism recorded by mistake', () => {
    expect(personKindRefusal(baptized, 'unbaptized', false)).toBeNull()
  })

  it.each(['isHelder', 'isServant', 'isAnointed'])('refuses to undo the baptism of someone with %s', flag => {
    expect(personKindRefusal({ ...baptized, [flag]: true }, 'unbaptized', false)).toBe('appointed')
  })

  it('refuses to undo the baptism of someone with a pioneer service', () => {
    expect(personKindRefusal(baptized, 'unbaptized', true)).toBe('pioneer')
  })

  it('refuses as a student a publisher with a pioneer service on an older record', () => {
    expect(personKindRefusal(unbaptized, 'student', true)).toBe('pioneer')
  })

  it('leaves an older record that breaks a rule savable while its kind stays', () => {
    expect(personKindRefusal(unbaptized, 'unbaptized', true)).toBeNull()
    expect(personKindRefusal({ ...baptized, isHelder: true }, 'baptized', true)).toBeNull()
  })
})
