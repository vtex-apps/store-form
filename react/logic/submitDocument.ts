import { MasterDataErrorGroup } from './masterDataError'

export const DOCUMENTS_ROUTE = '/_v/store-form/v1/documents'

export type SubmitFailureReason = 'rateLimited' | 'unavailable' | 'internal'

export type SubmitResult =
  | { type: 'success' }
  | { type: 'validation'; errors: MasterDataErrorGroup[] }
  | { type: 'failure'; reason: SubmitFailureReason }

interface SubmitParams {
  entity: string
  schema: string
  document: Record<string, unknown>
  rootPath?: string
}

/* The outcome is decided by status; 413 and the runtime's 429 carry no `code`. */
export const submitDocument = async ({
  entity,
  schema,
  document,
  rootPath = '',
}: SubmitParams): Promise<SubmitResult> => {
  let response: Response

  try {
    response = await fetch(`${rootPath}${DOCUMENTS_ROUTE}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entity, schema, document }),
    })
  } catch (e) {
    return { type: 'failure', reason: 'internal' }
  }

  if (response.status === 201) {
    return { type: 'success' }
  }

  if (response.status === 400) {
    const body = await response.json().catch(() => null)

    if (body && Array.isArray(body.errors)) {
      return { type: 'validation', errors: body.errors }
    }

    return { type: 'failure', reason: 'unavailable' }
  }

  if (response.status === 429) {
    return { type: 'failure', reason: 'rateLimited' }
  }

  if (
    response.status === 403 ||
    response.status === 413 ||
    response.status === 503
  ) {
    return { type: 'failure', reason: 'unavailable' }
  }

  return { type: 'failure', reason: 'internal' }
}
