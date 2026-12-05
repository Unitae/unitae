// Which slice of an event an old TemplateResponsible row delegated: the spiritual programme, or the service parts (sono,
// estrade, accueil, nettoyage). Nothing writes nor reads those rows any more (plan 9a): a restore reads an older
// archive's and gives them to its schedule templates (programme → programme, service → duties), which carry each
// schedule's responsible.

export const ResponsibilityScope = {
  Programme: 'programme',
  Service: 'service',
} as const

export type ResponsibilityScope = (typeof ResponsibilityScope)[keyof typeof ResponsibilityScope]

export const RESPONSIBILITY_SCOPES: ResponsibilityScope[] = [ResponsibilityScope.Programme, ResponsibilityScope.Service]

/**
 * The row for exactly one scope out of an included `responsibles` relation.
 *
 * Deliberately an exact match, not a covering one: the settings screens show
 * "who is named here", and a template with only a programme responsible must
 * render an empty service picker rather than echoing the programme role back.
 */
export function findResponsible<T extends { scope: string }>(responsibles: T[], scope: ResponsibilityScope): T | null {
  return responsibles.find(row => row.scope === scope) ?? null
}
