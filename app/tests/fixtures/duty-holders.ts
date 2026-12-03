import type { PrismaClient } from '~/database/generated/client'
import { combineLocalDateTime } from '~/shared/utils/event-time'

type Tx = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0]

const PARIS = 'Europe/Paris'
let seq = 0

/**
 * A published event of a kind with a duties schedule of four slots: one held by a group, one by a text, one by a person,
 * one open. The group's overseer and assistant have accounts, as does one of its members.
 */
export async function heldDuties(tx: Tx, congregationId: number, day = '2027-03-06') {
  const stamp = `${process.pid}-${Date.now()}-${seq++}`
  const person = async (firstname: string, publisherGroupId?: number) => {
    const member = await tx.member.create({ data: { firstname, lastname: 'TEST', publisherGroupId, congregationId } })
    const account = await tx.userAccount.create({
      data: { email: `${firstname}-${stamp}@test.com`, password: 'x', memberId: member.id, congregationId },
    })
    return { memberId: member.id, accountId: account.id }
  }
  const overseer = await person('Paul')
  const assistant = await person('Marc')
  const group = await tx.publisherGroup.create({
    data: {
      name: 'Groupe Nord',
      adress: '',
      responsibleId: overseer.memberId,
      deputyId: assistant.memberId,
      congregationId,
    },
  })
  for (const { memberId } of [overseer, assistant]) {
    await tx.member.update({ where: { id: memberId }, data: { publisherGroupId: group.id } })
  }
  const lea = await person('Léa', group.id)
  const nathan = await person('Nathan')
  const kind = await tx.eventTemplate.create({ data: { name: 'Témoignage', key: `t-${stamp}`, congregationId } })
  const template = await tx.scheduleTemplate.create({ data: { kind: 'duty', name: 'Points', congregationId } })
  const event = await tx.event.create({
    data: {
      name: 'Témoignage public',
      templateId: kind.id,
      status: 'released',
      startDate: combineLocalDateTime(day, '09:30', PARIS),
      endDate: combineLocalDateTime(day, '11:00', PARIS),
      congregationId,
    },
  })
  const schedule = await tx.schedule.create({
    data: {
      eventId: event.id,
      kind: 'duty',
      name: 'Points',
      status: 'published',
      scheduleTemplateId: template.id,
      congregationId,
    },
  })
  const slot = async (name: string, order: number, holder: object) => {
    const templateItem = await tx.templateItem.create({
      data: { name, order, scheduleTemplateId: template.id, allowsGroup: true, allowsText: true, congregationId },
    })
    const item = await tx.item.create({
      data: {
        ...{ name, order, eventId: event.id, scheduleId: schedule.id, templateItemId: templateItem.id, congregationId },
        ...{ allowsGroup: true, allowsText: true, ...holder },
      },
    })
    return { id: item.id, templateItemId: templateItem.id }
  }
  return {
    kindId: kind.id,
    kindKey: kind.key,
    eventId: event.id,
    scheduleId: schedule.id,
    group: { id: group.id, overseer, assistant, member: lea },
    person: nathan,
    slots: {
      group: await slot('Confluence', 0, { assigneeGroupId: group.id }),
      text: await slot('Marché', 1, { assigneeText: 'Assemblée de Vénissieux' }),
      person: await slot('Gare', 2, { assigneeId: nathan.memberId }),
      open: await slot('Bellecour', 3, {}),
    },
  }
}
