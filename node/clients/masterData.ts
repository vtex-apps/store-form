import { ExternalClient, InstanceOptions, IOContext } from '@vtex/api'

import { assertCreateOnly } from '../logic/allowedCalls'
import { MASTER_DATA_TIMEOUT_MS } from '../logic/constants'

export interface MasterDataResponse<T = any> {
  status: number
  data: T
}

export class MasterDataClient extends ExternalClient {
  constructor(context: IOContext, options?: InstanceOptions) {
    super(`http://api.vtex.com/${context.account}`, context, {
      ...options,
      retries: 0,
      timeout: MASTER_DATA_TIMEOUT_MS,
      headers: {
        ...options?.headers,
        /* Same variant store-graphql used, so error bodies keep the shape the front parses. */
        Accept: 'application/vnd.vtex.ds.v10+json',
      },
    })
  }

  /* Anonymous read of a public schema; the app token is not sent as a credential. */
  public getPublicSchema = async (
    entity: string,
    schema: string
  ): Promise<MasterDataResponse> => {
    const response = await this.http.getRaw(
      `/dataentities/${encodeURIComponent(
        entity
      )}/schemas/${encodeURIComponent(schema)}/public`,
      {
        validateStatus: () => true,
        metric: 'store-form-md-public-schema',
      }
    )

    return { status: response.status, data: response.data }
  }

  /* Create-only call, authenticated with the app token. */
  public createDocument = async (
    entity: string,
    schema: string,
    document: Record<string, unknown>
  ): Promise<MasterDataResponse> => {
    const path = `/dataentities/${encodeURIComponent(entity)}/documents`

    assertCreateOnly('POST', path)

    const response = await this.http.postRaw(
      `${path}?_schema=${encodeURIComponent(schema)}`,
      document,
      {
        validateStatus: () => true,
        metric: 'store-form-md-create',
        headers: {
          VtexIdclientAutCookie: this.context.authToken,
          'Content-Type': 'application/json',
        },
      }
    )

    return { status: response.status, data: response.data }
  }
}
