import { type RouterContext, redirect } from 'react-router'
import { commitSession, getSession } from '~/features/authentication/index.server'
import * as m from '~/i18n/paraglide/messages'
import { currentAccountContext, permissionsContext, withScopeFromContext } from '~/shared/auth/route-context.server'
import { ConflictError, NotFoundError, ValidationError } from '~/shared/errors/app-error.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { MemberId } from '~/shared/types/branded'
import { Permission } from '~/shared/types/permission'
import { requireParamId } from '~/shared/utils/params.server'

interface RouteContext {
  get<T>(context: RouterContext<T>): T
}

interface LifecycleActionConfig<T> {
  request: Request
  params: { publisherId?: string }
  context: RouteContext
  // Service that performs the actual mutation. Throws NotFoundError if the
  // member doesn't exist in the congregation scope.
  action: (db: TransactionClient, memberId: MemberId, congregationId: number, actorId: number) => Promise<T>
  // Flash message templates. `{name}` slot in messages is filled from
  // the Member's firstname + lastname.
  successMessage: (name: string) => string
  errorMessage: (name: string) => string
  // Optional post-condition: if returned false, the service ran but didn't
  // produce the expected state (e.g. togglePublisherStatus didn't flip the
  // flag). Surfaces an error flash instead of success.
  assertSuccess?: (result: T) => boolean
  // Why the submitted form cannot be applied (e.g. a departure dated in the future): flashed as the
  // error instead of running the service.
  refusal?: string | null
  // The service refuses by throwing a ConflictError or a ValidationError, whose message is flashed. Only
  // for a service that throws them before it writes anything: the error is caught inside the
  // transaction, which then commits whatever was already written.
  refusesByThrowing?: boolean
  // The message for one refusal the service throws before it writes anything; null for any other error,
  // which fails the request.
  refusalOf?: (error: unknown) => string | null
}

/**
 * Shared shell for the Member lifecycle action routes (mark-as-left, mark-as-returned,
 * mark-as-active, mark-as-inactive, make-publisher, make-student). All share:
 *
 *  1. Gate on `Permission.CanManagePublisherLifecycle`.
 *  2. Parse `:publisherId` as a `MemberId` brand.
 *  3. Self-X guard — the actor can't change their own publisher status.
 *  4. Look up the Member to compose a "{firstname lastname}" flash message.
 *  5. Run the service, catching `NotFoundError` (and, for a service that refuses by throwing, its
 *     refusal) to flash instead of 500.
 *  6. Redirect to the previous page (or the publisher view).
 */
export function runLifecycleAction<T>(config: LifecycleActionConfig<T>): Promise<Response> {
  const { request, params, context, action, refusal } = config
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)

  if (!permissions.has(Permission.CanManagePublisherLifecycle)) {
    throw redirect('/')
  }

  return withScopeFromContext(context, async db => {
    const session = await getSession(request.headers.get('Cookie'))
    const memberId = requireParamId<MemberId>(params.publisherId, '/publishers')

    if (currentUser.member?.id === memberId) {
      session.flash('error', m.publishers_view_lifecycle_self_error())
      return redirect(`/publishers/${memberId}/view`, {
        headers: { 'Set-Cookie': await commitSession(session) },
      })
    }

    const member = await db.member.findFirst({
      where: { id: memberId, congregationId: currentUser.congregationId },
      select: { firstname: true, lastname: true },
    })
    const name = member ? `${member.firstname} ${member.lastname}` : ''
    const [kind, message] = await outcome(member != null, refusal, config, name, () =>
      action(db, memberId, currentUser.congregationId, currentUser.id),
    )
    session.flash(kind, message)

    const previousPage = request.headers.get('referer')
    return redirect(previousPage ?? `/publishers/${memberId}/view`, {
      headers: { 'Set-Cookie': await commitSession(session) },
    })
  })
}

/** What to flash: the member is missing, the form was refused, or the service ran and did, or did not, get there. */
async function outcome<T>(
  found: boolean,
  refusal: string | null | undefined,
  config: LifecycleActionConfig<T>,
  name: string,
  run: () => Promise<T>,
): Promise<['success' | 'error', string]> {
  if (!found) return ['error', config.errorMessage(name)]
  if (refusal) return ['error', refusal]
  const ran = await runService(run, config)
  if (ran.kind === 'refused') return ['error', ran.message]
  return ran.kind === 'done' ? ['success', config.successMessage(name)] : ['error', config.errorMessage(name)]
}

type ServiceOutcome = { kind: 'done' } | { kind: 'failed' } | { kind: 'refused'; message: string }

/**
 * Runs the lifecycle service: whether it produced the state it was asked for, failed to (a missing member, a
 * post-condition not met), or, for a service that refuses by throwing, why it refused.
 */
async function runService<T>(run: () => Promise<T>, config: LifecycleActionConfig<T>): Promise<ServiceOutcome> {
  try {
    const result = await run()
    return config.assertSuccess == null || config.assertSuccess(result) ? { kind: 'done' } : { kind: 'failed' }
  } catch (error) {
    if (config.refusesByThrowing && (error instanceof ConflictError || error instanceof ValidationError)) {
      return { kind: 'refused', message: error.message }
    }
    const refusal = config.refusalOf?.(error)
    if (refusal) return { kind: 'refused', message: refusal }
    if (!(error instanceof NotFoundError)) throw error
    return { kind: 'failed' }
  }
}
