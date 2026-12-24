import { describe, expect, it } from 'vitest'
import { ARCHIVE_VERSION, ENTITY_FILES, EntityIdMap, SUPPORTED_ARCHIVE_VERSIONS } from './data-transfer.type'

describe('EntityIdMap', () => {
  it('stores and retrieves a mapped ID', () => {
    const map = new EntityIdMap()
    map.set('users', 10, 42)

    expect(map.get('users', 10)).toBe(42)
  })

  it('stores IDs for different entity types independently', () => {
    const map = new EntityIdMap()
    map.set('users', 1, 100)
    map.set('territories', 1, 200)

    expect(map.get('users', 1)).toBe(100)
    expect(map.get('territories', 1)).toBe(200)
  })

  it('throws when getting a missing ID', () => {
    const map = new EntityIdMap()

    expect(() => map.get('users', 999)).toThrow('Missing ID mapping for users#999')
  })

  it('throws when getting from an unknown entity type', () => {
    const map = new EntityIdMap()
    map.set('users', 1, 10)

    expect(() => map.get('territories', 1)).toThrow('Missing ID mapping for territories#1')
  })

  it('overwrites a previous mapping for the same entity and old ID', () => {
    const map = new EntityIdMap()
    map.set('users', 5, 50)
    map.set('users', 5, 99)

    expect(map.get('users', 5)).toBe(99)
  })

  describe('getOptional', () => {
    it('returns the mapped ID when it exists', () => {
      const map = new EntityIdMap()
      map.set('users', 10, 42)

      expect(map.getOptional('users', 10)).toBe(42)
    })

    it('returns null for a missing ID', () => {
      const map = new EntityIdMap()

      expect(map.getOptional('users', 999)).toBeNull()
    })

    it('returns null for null input', () => {
      const map = new EntityIdMap()
      map.set('users', 1, 10)

      expect(map.getOptional('users', null)).toBeNull()
    })

    it('returns null for undefined input', () => {
      const map = new EntityIdMap()

      expect(map.getOptional('users', undefined)).toBeNull()
    })

    it('returns null for an unknown entity type', () => {
      const map = new EntityIdMap()

      expect(map.getOptional('unknown', 1)).toBeNull()
    })
  })
})

describe('ARCHIVE_VERSION', () => {
  it('accepts the version it writes', () => {
    expect(SUPPORTED_ARCHIVE_VERSIONS).toContain(ARCHIVE_VERSION)
  })

  // 2.30, 2.32 and 2.33 shipped before the repetitions (2.34), their values 2.35, audiences 2.36, the type's old
  // responsibles' end 2.37; 2.28, 2.29 and 2.31 were never written. 2.40 and 2.41 are read as well, 2.42 too, and 2.43 (the current one).
  it('reads a 2.30, a 2.32 and a 2.33 archive, and lists no version never written', () => {
    expect(SUPPORTED_ARCHIVE_VERSIONS.slice(-14)).toEqual([
      '2.35',
      '2.36',
      '2.37',
      '2.38',
      '2.39',
      '2.40',
      '2.41',
      '2.42',
      '2.43',
      '2.44',
      '2.45',
      '2.46',
      '2.47',
      '2.48',
    ])
    for (const never of ['2.28', '2.29', '2.31']) expect(SUPPORTED_ARCHIVE_VERSIONS).not.toContain(never)
  })

  it('is the current 2.48 schema version', () => {
    expect(ARCHIVE_VERSION).toBe('2.48')
  })

  it('still imports 2.22 archives, whose template items all belong to a kind', () => {
    expect(SUPPORTED_ARCHIVE_VERSIONS).toContain('2.22')
  })

  it('still imports 2.21 archives, whose template parts are copies per room', () => {
    expect(SUPPORTED_ARCHIVE_VERSIONS).toContain('2.21')
  })

  it('still imports 2.19 archives', () => {
    expect(SUPPORTED_ARCHIVE_VERSIONS).toContain('2.19')
  })
})

type EntityFile = (typeof ENTITY_FILES)[number]

describe('ENTITY_FILES', () => {
  it('contains the expected entity types in dependency order', () => {
    expect(ENTITY_FILES[0]).toBe('congregation')
    expect(ENTITY_FILES).toContain('members')
    expect(ENTITY_FILES).toContain('user-accounts')
    expect(ENTITY_FILES).toContain('member-role-assignments')
    expect(ENTITY_FILES).toContain('territories')
    expect(ENTITY_FILES).toContain('board-documents')
  })

  it('has absences after the records, accounts and events they point at', () => {
    const at = (file: EntityFile) => ENTITY_FILES.indexOf(file)
    expect(at('absences')).toBeGreaterThan(at('members'))
    expect(at('absences')).toBeGreaterThan(at('user-accounts'))
    expect(at('absences')).toBeGreaterThan(at('events'))
  })

  it('has the schedules between what they point at and the items that name them', () => {
    const at = (file: EntityFile) => ENTITY_FILES.indexOf(file)
    expect(at('schedule-templates')).toBeGreaterThan(at('roles'))
    expect(at('schedule-templates')).toBeLessThan(at('programme-template-parts'))
    expect(at('kind-schedule-templates')).toBeGreaterThan(at('programme-templates'))
    expect(at('kind-schedule-templates')).toBeGreaterThan(at('schedule-templates'))
    expect(at('schedules')).toBeGreaterThan(at('events'))
    expect(at('schedules')).toBeLessThan(at('programme-part-assignments'))
  })

  it('has a template’s rooms after its schedule template and the parts held in them', () => {
    const at = (file: EntityFile) => ENTITY_FILES.indexOf(file)
    expect(at('schedule-template-rooms')).toBeGreaterThan(at('schedule-templates'))
    expect(at('programme-template-part-rooms')).toBeGreaterThan(at('schedule-template-rooms'))
    expect(at('programme-template-part-rooms')).toBeGreaterThan(at('programme-template-parts'))
  })

  it('has attendance after the events it belongs to and the accounts that entered it', () => {
    const at = (file: EntityFile) => ENTITY_FILES.indexOf(file)
    expect(at('attendance')).toBeGreaterThan(at('events'))
    expect(at('attendance')).toBeGreaterThan(at('user-accounts'))
  })

  it('has members before publisher-groups (dependency order)', () => {
    const membersIndex = ENTITY_FILES.indexOf('members')
    const groupsIndex = ENTITY_FILES.indexOf('publisher-groups')

    expect(membersIndex).toBeLessThan(groupsIndex)
  })

  it('has members before emergency-contacts (dependency order)', () => {
    expect(ENTITY_FILES.indexOf('members')).toBeLessThan(ENTITY_FILES.indexOf('emergency-contacts'))
  })

  it('includes pioneer-goals (congregation-scoped, no cross-entity refs)', () => {
    expect(ENTITY_FILES).toContain('pioneer-goals')
  })

  it('has members before pioneer-enrolments (dependency order)', () => {
    expect(ENTITY_FILES).toContain('pioneer-enrolments')
    expect(ENTITY_FILES.indexOf('members')).toBeLessThan(ENTITY_FILES.indexOf('pioneer-enrolments'))
  })

  const PRESET_ORDERING: [EntityFile, EntityFile][] = [
    ['roles', 'part-presets'],
    ['part-presets', 'programme-template-parts'],
    ['part-presets', 'programme-part-assignments'],
  ]

  it.each(PRESET_ORDERING)('has %s before %s (dependency order)', (before, after) => {
    // The importer resolves presetId through the id map filled by the presets
    // step. Reordering these would not fail a type check — the parts would
    // simply import with no kind, and their share messages would vanish.
    expect(ENTITY_FILES.indexOf(before)).toBeLessThan(ENTITY_FILES.indexOf(after))
  })

  it('has territories before attributions (dependency order)', () => {
    const territoriesIndex = ENTITY_FILES.indexOf('territories')
    const attributionsIndex = ENTITY_FILES.indexOf('attributions')

    expect(territoriesIndex).toBeLessThan(attributionsIndex)
  })

  it('has board-sections before board-documents (dependency order)', () => {
    const sectionsIndex = ENTITY_FILES.indexOf('board-sections')
    const documentsIndex = ENTITY_FILES.indexOf('board-documents')

    expect(sectionsIndex).toBeLessThan(documentsIndex)
  })

  it('has programme-templates before events (dependency order)', () => {
    const templatesIndex = ENTITY_FILES.indexOf('programme-templates')
    const eventsIndex = ENTITY_FILES.indexOf('events')

    expect(templatesIndex).toBeLessThan(eventsIndex)
  })

  it('has the repetitions after the kinds they belong to and before the events that name them (2.34)', () => {
    const at = (file: EntityFile) => ENTITY_FILES.indexOf(file)
    expect(at('recurrence-rules')).toBeGreaterThan(at('programme-templates'))
    expect(at('recurrence-rules')).toBeLessThan(at('events'))
  })

  it('has roles before role-permissions (dependency order)', () => {
    expect(ENTITY_FILES.indexOf('roles')).toBeLessThan(ENTITY_FILES.indexOf('role-permissions'))
  })

  it('has roles and user-accounts before user-role-assignments (dependency order)', () => {
    const userRoleAssignmentsIndex = ENTITY_FILES.indexOf('user-role-assignments')
    expect(ENTITY_FILES.indexOf('roles')).toBeLessThan(userRoleAssignmentsIndex)
    expect(ENTITY_FILES.indexOf('user-accounts')).toBeLessThan(userRoleAssignmentsIndex)
  })

  it('has roles and members before member-role-assignments (dependency order)', () => {
    const memberRoleAssignmentsIndex = ENTITY_FILES.indexOf('member-role-assignments')
    expect(ENTITY_FILES.indexOf('roles')).toBeLessThan(memberRoleAssignmentsIndex)
    expect(ENTITY_FILES.indexOf('members')).toBeLessThan(memberRoleAssignmentsIndex)
  })

  it('has members before our-speakers (dependency order)', () => {
    expect(ENTITY_FILES.indexOf('members')).toBeLessThan(ENTITY_FILES.indexOf('our-speakers'))
  })

  it('has speaker-congregations before external-speakers (dependency order)', () => {
    expect(ENTITY_FILES.indexOf('speaker-congregations')).toBeLessThan(ENTITY_FILES.indexOf('external-speakers'))
  })

  it('has external-speakers before programme-part-assignments (dependency order)', () => {
    expect(ENTITY_FILES.indexOf('external-speakers')).toBeLessThan(ENTITY_FILES.indexOf('programme-part-assignments'))
  })

  it('has board-sections and roles before board-section-visibility-roles (dependency order)', () => {
    const visibilityIndex = ENTITY_FILES.indexOf('board-section-visibility-roles')
    expect(ENTITY_FILES.indexOf('board-sections')).toBeLessThan(visibilityIndex)
    expect(ENTITY_FILES.indexOf('roles')).toBeLessThan(visibilityIndex)
  })

  it('has territory-kinds and roles before territory-kind-allowed-roles (dependency order)', () => {
    const allowedIndex = ENTITY_FILES.indexOf('territory-kind-allowed-roles')
    expect(ENTITY_FILES.indexOf('territory-kinds')).toBeLessThan(allowedIndex)
    expect(ENTITY_FILES.indexOf('roles')).toBeLessThan(allowedIndex)
  })

  it('has programme-template-parts before programme-template-part-allowed-roles (dependency order)', () => {
    expect(ENTITY_FILES.indexOf('programme-template-parts')).toBeLessThan(
      ENTITY_FILES.indexOf('programme-template-part-allowed-roles'),
    )
  })

  it('has programme-part-assignments before programme-part-assignment-allowed-roles (dependency order)', () => {
    expect(ENTITY_FILES.indexOf('programme-part-assignments')).toBeLessThan(
      ENTITY_FILES.indexOf('programme-part-assignment-allowed-roles'),
    )
  })
})
