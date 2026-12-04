import { afterAll, describe, expect, it } from 'vitest'
import { disconnectAudiences, inAudienceCongregation } from './audience.test-fixture'
import { audienceChoices } from './audience-choices.queries'

// What « Pour qui » offers (spec D81): the congregation's groups, the roles a reader can hold, and its people still with
// it, and someone the audience already names who has left meanwhile, so that saving it again keeps them. Rolled back.

afterAll(disconnectAudiences)

describe('audienceChoices', () => {
  it('offers the groups, roles a person holds and people of the congregation, nothing of another', async () => {
    const outcome = await inAudienceCongregation(async f => {
      const admin = await f.db.role.create({
        data: { key: 'admin', isBuiltIn: true, congregationId: f.congregationId },
      })
      const committee = await f.db.role.create({
        data: { key: 'service-committee', isBuiltIn: true, congregationId: f.congregationId },
      })
      const choices = await audienceChoices(f.db, f.congregationId)
      return { f, choices, admin: admin.id, committee: committee.id }
    })
    const { f, choices } = outcome
    expect(choices.groups.map(group => group.id).sort()).toEqual([...f.groups].sort())
    expect(choices.roles.map(role => role.id).sort()).toEqual([...f.roles].sort())
    expect(choices.people.map(person => person.id)).toEqual(expect.arrayContaining([...f.members]))
    const offered = [...choices.groups, ...choices.roles, ...choices.people].map(each => each.id)
    expect(offered).not.toContain(f.foreign.groupId)
    expect(offered).not.toContain(outcome.admin)
    expect(offered).not.toContain(outcome.committee)
  })

  it('keeps someone who left when the audience names them, and no one else who left', async () => {
    const outcome = await inAudienceCongregation(async f => {
      const left = new Date('2026-01-01')
      await f.db.member.updateMany({ where: { id: { in: [f.members[1], f.members[2]] } }, data: { leftAt: left } })
      const choices = await audienceChoices(f.db, f.congregationId, f.some({ members: [f.members[1]] }))
      return { f, people: choices.people.map(person => person.id) }
    })
    expect(outcome.people).toContain(outcome.f.members[1])
    expect(outcome.people).not.toContain(outcome.f.members[2])
  })
})
