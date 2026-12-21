import { json } from 'co-body'
import {
  ClientsConfig,
  method,
  ParamsContext,
  RecorderState,
  Service,
  ServiceContext,
} from '@vtex/api'

import { Clients } from './clients'
import { AllowedFormsCache, parseAllowedForms } from './logic/allowedForms'
import { BODY_LIMIT } from './logic/constants'
import {
  accountLimiter,
  checkAccountLimit,
  createDocument,
  Outcome,
  schemaCache,
} from './logic/createDocument'

type Context = ServiceContext<Clients, RecorderState, ParamsContext>

const clients: ClientsConfig<Clients> = {
  implementation: Clients,
  options: {},
}

const WARN_RESULTS = [
  'field_not_allowed',
  'body_rejected',
  'entity_not_allowed',
  'form_not_allowed',
  'validation_divergence',
  'validator_unavailable',
  'rate_limited',
]
const ERROR_RESULTS = ['credential_rejected', 'upstream_error']

const report = (ctx: Context, outcome: Outcome) => {
  const { account } = ctx.vtex
  const results = [outcome.result as string]

  if (outcome.divergent) {
    results.push('validation_divergence')
  }

  if (outcome.validatorUnavailable) {
    results.push('validator_unavailable')
  }

  /*
   * One counter per result, no labels: the accumulator keeps a single value per
   * label (last write wins) and `entity` comes from anonymous input. Account and
   * entity stay in the log. A zero duration is what makes the counter increment.
   */
  results.forEach(result => {
    ;(global as any).metrics?.batch(`store-form-${result}`, [0, 0])
  })

  const payload = {
    message: 'store-form create document',
    result: results.join(','),
    status: outcome.status,
    account,
    ...outcome.details,
  }

  if (results.some(r => ERROR_RESULTS.includes(r))) {
    ctx.vtex.logger.error(payload)
  } else if (results.some(r => WARN_RESULTS.includes(r))) {
    ctx.vtex.logger.warn(payload)
  } else {
    ctx.vtex.logger.info(payload)
  }
}

const allowedFormsCache = new AllowedFormsCache()

const loadAllowedForms = (ctx: Context) =>
  allowedFormsCache.get(`${ctx.vtex.account}:${ctx.vtex.workspace}`, async () => {
    let settings: unknown

    try {
      settings = await ctx.clients.apps.getAppSettings(process.env.VTEX_APP_ID as string)
    } catch (e) {
      /* No settings saved yet: an empty list, which refuses everything. */
      if ((e as { response?: { status?: number } })?.response?.status !== 404) {
        throw e
      }
    }

    const allowed = parseAllowedForms(settings)

    if (allowed.malformed > 0) {
      ctx.vtex.logger.warn({
        message: 'store-form allowedForms has malformed entries',
        malformed: allowed.malformed,
      })
    }

    return allowed
  })

const documents = async (ctx: Context) => {
  let body: unknown

  const limited = checkAccountLimit(accountLimiter, ctx.vtex.account)

  if (limited) {
    report(ctx, limited)
    ctx.status = limited.status
    ctx.body = limited.body
    ctx.set('Cache-Control', 'no-store')

    return
  }

  try {
    body = await json(ctx.req, { limit: BODY_LIMIT })
  } catch (e) {
    const status = (e as { status?: number }).status === 413 ? 413 : 400

    report(ctx, {
      status,
      body: null,
      result: 'body_rejected',
      details: { reason: status === 413 ? 'payload_too_large' : 'malformed_json' },
    })
    ctx.status = status
    ctx.body = status === 413 ? { message: 'Payload too large' } : { code: 'FIELD_NOT_ALLOWED' }

    return
  }

  let outcome: Outcome

  try {
    outcome = await createDocument(
      {
        account: ctx.vtex.account,
        getAllowedForms: () => loadAllowedForms(ctx),
        masterData: ctx.clients.masterData,
        cache: schemaCache,
      },
      body
    )
  } catch (e) {
    /* Never let an unexpected throw escape unreported or leak details. */
    outcome = {
      status: 502,
      body: { code: 'UPSTREAM_ERROR' },
      result: 'upstream_error',
      details: { step: 'unexpected', error: (e as Error)?.name },
    }
  }

  report(ctx, outcome)

  ctx.status = outcome.status
  ctx.body = outcome.body
  ctx.set('Cache-Control', 'no-store')
}

export default new Service<Clients, RecorderState, ParamsContext>({
  clients,
  routes: {
    documents: method({ POST: documents }),
  },
})
