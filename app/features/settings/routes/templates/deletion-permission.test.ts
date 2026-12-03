import { describe, expect, it, vi } from 'vitest'

// What « Supprimer… » says of a type is the types' managers' to read, who delete them: not a kind's own responsible's
// (D70), nor a programme manager's. Services are stubbed: nothing here reaches a database.

const asked = vi.hoisted(() => [] as number[])
vi.mock('~/shared/auth/route-context.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/auth/route-context.server')>()),
  withScopeFromContext: (_context: unknown, run: (db: unknown, congregationId: number) => unknown) => run({}, 1),
}))
vi.mock('~/features/events/index.server', () => ({
  kindDeletion: vi.fn(async (_db: unknown, kindId: number) => {
    asked.push(kindId)
    return kindId === 404 ? null : { counted: 0 }
  }),
}))

const { Permission } = await import('~/shared/types/permission')
const { respond, routeContext } = await import('~/tests/helpers/route-action')
const { loader } = await import('./deletion')

const read = (rights: (typeof Permission)[keyof typeof Permission][], templateId = '4') =>
  loader({
    request: new Request(`https://unitae.example.test/settings/templates/${templateId}/deletion`),
    params: { templateId },
    context: routeContext(rights),
  } as never)

describe('what deleting a type takes', () => {
  it('is read by the types’ managers alone', async () => {
    expect(await read([Permission.CanManageProgramTemplates])).toEqual({ deletion: { counted: 0 } })
    const refused = await respond(() => read([Permission.CanManagePrograms]))
    expect(refused.headers.get('Location')).toBe('/settings')
    expect(asked).toEqual([4])
  })

  it('sends back from a type that is not there', async () => {
    const gone = await respond(() => read([Permission.CanManageProgramTemplates], '404'))
    expect(gone.headers.get('Location')).toBe('/settings/templates')
  })
})
