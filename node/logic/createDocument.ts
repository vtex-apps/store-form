import {
  ACCOUNT_LIMIT_PER_MINUTE,
  VALIDATION_MODE,
  ValidationMode,
} from './constants'
import { AccountLimiter } from './accountLimiter'
import { AllowedForms } from './allowedForms'
import { SchemaCache, SchemaEntry } from './schemaCache'
import {
  CreateDocumentRequest,
  findDisallowedKeys,
  isBlockedEntity,
  parseRequest,
} from './guard'
import { MasterDataValidationError, validateDocument } from './validator'

export type RefusalCode =
  | 'FIELD_NOT_ALLOWED'
  | 'ENTITY_NOT_ALLOWED'
  | 'FORM_NOT_ALLOWED'
  | 'RATE_LIMITED'
  | 'UPSTREAM_ERROR'
  | 'CREDENTIAL_REJECTED'

export type Result =
  | 'created'
  | 'validation_error'
  | 'validation_divergence'
  | 'field_not_allowed'
  | 'body_rejected'
  | 'entity_not_allowed'
  | 'form_not_allowed'
  | 'rate_limited'
  | 'credential_rejected'
  | 'upstream_error'

export interface Outcome {
  status: number
  body: unknown
  result: Result
  /* True when the document was written despite diverging from the schema. */
  divergent?: boolean
  /* True when the document was written with no schema validation at all. */
  validatorUnavailable?: boolean
  /* Safe to log: names and pointers only, never values. */
  details?: Record<string, unknown>
}

export interface MasterDataLike {
  getPublicSchema(
    entity: string,
    schema: string
  ): Promise<{ status: number; data: any }>
  createDocument(
    entity: string,
    schema: string,
    document: Record<string, unknown>
  ): Promise<{ status: number; data: any }>
}

export interface Deps {
  account: string
  /* Forms the merchant listed in the app settings; anything else is refused. */
  getAllowedForms: () => Promise<AllowedForms>
  masterData: MasterDataLike
  cache: SchemaCache
  mode?: ValidationMode
}

export const accountLimiter = new AccountLimiter(ACCOUNT_LIMIT_PER_MINUTE)
export const schemaCache = new SchemaCache()

const refuse = (
  status: number,
  code: RefusalCode,
  result: Result,
  details?: Record<string, unknown>
): Outcome => ({ status, body: { code }, result, details })

const isObject = (value: unknown): value is Record<string, any> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/* Master Data errors are re-shaped so no submitted value is echoed back. */
const sanitizeMasterDataErrors = (data: any) => {
  if (!isObject(data) || !Array.isArray(data.errors)) {
    return { errors: [] }
  }

  const errors = data.errors
    .filter(isObject)
    .map((group: Record<string, any>) => ({
      schema: typeof group.schema === 'string' ? group.schema : '',
      errors: Array.isArray(group.errors)
        ? group.errors.filter(isObject).map((e: Record<string, any>) => ({
            Message: String(e.ErrorType ?? ''),
            Path: String(e.Path ?? ''),
            Value:
              e.ErrorType === 'required' && Array.isArray(e.Value)
                ? e.Value
                : null,
            SchemaId: String(e.SchemaId ?? ''),
            ErrorType: String(e.ErrorType ?? ''),
          }))
        : [],
    }))

  return { errors }
}

const MAX_LOGGED_FIELDS = 20
const MAX_LOGGED_FIELD_LENGTH = 100

/* Key names come from the caller: cap how many are logged and how long each is. */
const loggableFields = (pointers: string[]) => ({
  fields: pointers
    .slice(0, MAX_LOGGED_FIELDS)
    .map(pointer => pointer.slice(0, MAX_LOGGED_FIELD_LENGTH)),
  fieldCount: pointers.length,
})

/* Checked before the body is read, so refused callers cost no parsing. */
export const checkAccountLimit = (
  limiter: AccountLimiter,
  account: string
): Outcome | null =>
  limiter.allow(account)
    ? null
    : refuse(429, 'RATE_LIMITED', 'rate_limited', { scope: 'account' })

const loadSchema = (
  deps: Deps,
  request: CreateDocumentRequest
): Promise<SchemaEntry | Outcome> => {
  const key = `${deps.account}:${request.entity}:${request.schema}`
  const cached = deps.cache.get(key)

  if (cached) {
    return Promise.resolve(cached)
  }

  const pending = deps.cache.inflight.get(key)

  if (pending) {
    return pending
  }

  const load = fetchSchema(deps, request, key).finally(() =>
    deps.cache.inflight.delete(key)
  )

  deps.cache.inflight.set(key, load)

  return load
}

const fetchSchema = async (
  deps: Deps,
  request: CreateDocumentRequest,
  key: string
): Promise<SchemaEntry | Outcome> => {
  let response

  try {
    response = await deps.masterData.getPublicSchema(
      request.entity,
      request.schema
    )
  } catch (e) {
    return refuse(502, 'UPSTREAM_ERROR', 'upstream_error', {
      step: 'schema',
    })
  }

  if (response.status === 403 || response.status === 404) {
    deps.cache.setRefused(key)

    return { allowed: false }
  }

  if (response.status !== 200 || !isObject(response.data)) {
    return refuse(502, 'UPSTREAM_ERROR', 'upstream_error', {
      step: 'schema',
      upstreamStatus: response.status,
    })
  }

  return deps.cache.setAllowed(key, response.data)
}

const isOutcome = (value: SchemaEntry | Outcome): value is Outcome =>
  'result' in value

export const createDocument = async (
  deps: Deps,
  body: unknown
): Promise<Outcome> => {
  const request = parseRequest(body)

  if (!request) {
    return refuse(400, 'FIELD_NOT_ALLOWED', 'field_not_allowed', {
      reason: 'malformed_body',
    })
  }

  const identity = { entity: request.entity, schema: request.schema }

  if (isBlockedEntity(request.entity)) {
    return refuse(403, 'ENTITY_NOT_ALLOWED', 'entity_not_allowed', identity)
  }

  let allowedForms: AllowedForms

  try {
    allowedForms = await deps.getAllowedForms()
  } catch (e) {
    /* Fail closed: without the list, nothing is written. */
    return refuse(502, 'UPSTREAM_ERROR', 'upstream_error', {
      ...identity,
      step: 'settings',
    })
  }

  if (!allowedForms.has(request.entity, request.schema)) {
    return refuse(403, 'FORM_NOT_ALLOWED', 'form_not_allowed', {
      ...identity,
      reason: 'not_in_allowlist',
    })
  }

  const loaded = await loadSchema(deps, request)

  if (isOutcome(loaded)) {
    return { ...loaded, details: { ...identity, ...loaded.details } }
  }

  if (!loaded.allowed) {
    return refuse(403, 'FORM_NOT_ALLOWED', 'form_not_allowed', identity)
  }

  const disallowed = findDisallowedKeys(request.document, loaded.schema)

  if (disallowed.length > 0) {
    return refuse(400, 'FIELD_NOT_ALLOWED', 'field_not_allowed', {
      ...identity,
      ...loggableFields(disallowed),
    })
  }

  let divergences: MasterDataValidationError[] = []
  let validatorUnavailable = !loaded.validator

  if (loaded.validator) {
    try {
      divergences = validateDocument(loaded.validator, request.document)
    } catch (e) {
      validatorUnavailable = true
      deps.cache.disableValidator(
        `${deps.account}:${request.entity}:${request.schema}`
      )
    }
  }

  if (divergences.length > 0 && (deps.mode ?? VALIDATION_MODE) === 'block') {
    return {
      status: 400,
      body: { errors: [{ schema: request.schema, errors: divergences }] },
      result: 'validation_error',
      details: { ...identity, errors: summarize(divergences) },
    }
  }

  let response

  try {
    response = await deps.masterData.createDocument(
      request.entity,
      request.schema,
      request.document
    )
  } catch (e) {
    return refuse(502, 'UPSTREAM_ERROR', 'upstream_error', {
      ...identity,
      step: 'create',
    })
  }

  const { status, data } = response

  if (status >= 200 && status < 300) {
    const id = isObject(data) ? data.Id ?? data.DocumentId ?? data.id : null

    return {
      status: 201,
      body: { id },
      result: 'created',
      divergent: divergences.length > 0,
      validatorUnavailable,
      details: {
        ...identity,
        ...(divergences.length > 0 && { errors: summarize(divergences) }),
      },
    }
  }

  if (status === 400) {
    return {
      status: 400,
      body: sanitizeMasterDataErrors(data),
      result: 'validation_error',
      details: identity,
    }
  }

  if (status === 401 || status === 403) {
    return refuse(503, 'CREDENTIAL_REJECTED', 'credential_rejected', {
      ...identity,
      upstreamStatus: status,
    })
  }

  if (status === 429) {
    return refuse(429, 'RATE_LIMITED', 'rate_limited', {
      ...identity,
      scope: 'upstream',
    })
  }

  return refuse(502, 'UPSTREAM_ERROR', 'upstream_error', {
    ...identity,
    step: 'create',
    upstreamStatus: status,
  })
}

const summarize = (errors: MasterDataValidationError[]) =>
  errors.map(e => ({
    type: e.ErrorType,
    schemaId: e.SchemaId,
    ...(e.ErrorType === 'required' && { fields: e.Value }),
  }))
