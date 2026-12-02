import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/shared/domain/audit.server', () => ({
  AuditAction: { TemplateCreated: 'event_template.created' },
  audit: vi.fn(),
}))

const { createEventTemplate } = await import('./event-template.server')
const { audit } = await import('~/shared/domain/audit.server')

const mockDb = {
  eventTemplate: {
    create: vi.fn(),
  },
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('createEventTemplate', () => {
  // Its repetitions say when it takes place (D77): none yet, and the job must make none of its own.
  it('creates a template that comes back on no day', async () => {
    const expected = { id: 2, name: 'Special', key: 'special' }
    mockDb.eventTemplate.create.mockResolvedValue(expected)

    const result = await createEventTemplate(mockDb as never, {
      name: 'Special',
      key: 'special',
      congregationId: 10,
      actorId: 9,
    })

    expect(result).toEqual(expected)
    expect(mockDb.eventTemplate.create).toHaveBeenCalledWith({
      data: { name: 'Special', key: 'special', isRecurring: false, congregationId: 10 },
    })
  })

  it('says in the audit log that the template was created', async () => {
    mockDb.eventTemplate.create.mockResolvedValue({ id: 4, name: 'Reunion' })

    await createEventTemplate(mockDb as never, {
      name: 'Reunion',
      key: 'meeting',
      congregationId: 10,
      actorId: 9,
    })

    expect(audit).toHaveBeenCalledWith({
      action: 'event_template.created',
      congregationId: 10,
      actorId: 9,
      entityType: 'EventTemplate',
      entityId: 4,
      metadata: { name: 'Reunion' },
    })
  })
})
