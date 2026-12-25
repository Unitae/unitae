import { z } from 'zod'
import { PERSON_KINDS, type PersonKind } from '~/features/publishers/model/person-kind'
import { nameSchema } from '~/shared/utils/name'
import { phoneSchema } from '~/shared/utils/phone'

const checkbox = z
  .string()
  .optional()
  .transform(v => v === 'on')
export const calendarDay = z.iso.date().optional().or(z.literal(''))

/** A baptized publisher comes with their baptism date: without one, nothing tells them from an unbaptized one. */
export function hasBaptismDate({ kind, baptismDate }: { kind: PersonKind; baptismDate?: string }): boolean {
  return kind !== 'baptized' || !!baptismDate
}

// The publisher form, shared by the new and edit pages. The kind of person becomes the publisher flag; a baptized
// publisher needs a baptism date, and whatever belongs to baptized publishers is dropped for the others. The
// nomination is one choice (none, ministerial servant, elder), turned into the two flags the member keeps; a sister is
// named to neither, whatever the form says. `openedKind` is what the edit page showed when it was loaded.
export const publisherFormSchema = z
  .object({
    kind: z.enum(PERSON_KINDS),
    openedKind: z.enum(PERSON_KINDS).optional(),
    firstname: nameSchema,
    lastname: nameSchema,
    email: z.string().email().optional().or(z.literal('')),
    gender: z.enum(['male', 'female']),
    birthDate: calendarDay,
    baptismDate: calendarDay,
    arrivedAt: calendarDay,
    nomination: z.enum(['none', 'servant', 'elder']).optional(),
    isAnointed: checkbox,
    group: z.preprocess(v => (v === '' || v === undefined ? undefined : v), z.coerce.number().optional()),
    phone: phoneSchema,
    address: z.string().optional().default(''),
  })
  .refine(hasBaptismDate, { path: ['baptismDate'] })
  .transform(({ nomination, ...value }) => {
    const baptized = value.kind === 'baptized'
    const appointable = baptized && value.gender === 'male'
    return {
      ...value,
      isPublisher: value.kind !== 'student',
      baptismDate: baptized ? value.baptismDate : '',
      isAnointed: baptized && value.isAnointed,
      isServant: appointable && nomination === 'servant',
      isHelder: appointable && nomination === 'elder',
    }
  })

export type PublisherFormInput = z.infer<typeof publisherFormSchema>
