import { submitDocument } from '../logic/submitDocument'
import { parseMasterDataError } from '../logic/masterDataError'

const mockFetch = (status: number, body?: unknown) => {
  ;(global as any).fetch = jest.fn().mockResolvedValue({
    status,
    json: () =>
      body === undefined ? Promise.reject(new Error('no body')) : Promise.resolve(body),
  })
}

const params = { entity: 'FC', schema: 'contact', document: { name: 'Ana' } }

describe('submitDocument', () => {
  it('posts to the route under the rootPath', async () => {
    mockFetch(201, { id: '1' })

    const result = await submitDocument({ ...params, rootPath: '/br' })

    expect(result).toEqual({ type: 'success' })
    expect((global as any).fetch).toHaveBeenCalledWith(
      '/br/_v/store-form/v1/documents',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(params),
      })
    )
  })

  it('returns validation errors from a 400 with a list', async () => {
    const errors = [{ schema: 'contact', errors: [] }]

    mockFetch(400, { errors })
    expect(await submitDocument(params)).toEqual({ type: 'validation', errors })
  })

  it('treats a 400 with a refusal code as unavailable', async () => {
    mockFetch(400, { code: 'FIELD_NOT_ALLOWED' })
    expect(await submitDocument(params)).toEqual({ type: 'failure', reason: 'unavailable' })
  })

  it.each([
    [429, 'rateLimited'],
    [403, 'unavailable'],
    [413, 'unavailable'],
    [503, 'unavailable'],
    [502, 'internal'],
    [500, 'internal'],
  ])('maps status %s to %s', async (status, reason) => {
    mockFetch(status, {})
    expect(await submitDocument(params)).toEqual({ type: 'failure', reason })
  })

  it('maps a network failure to internal', async () => {
    ;(global as any).fetch = jest.fn().mockRejectedValue(new Error('offline'))
    expect(await submitDocument(params)).toEqual({ type: 'failure', reason: 'internal' })
  })
})

describe('parseMasterDataError', () => {
  it('marks required fields of the right object and handles pattern', () => {
    const record = parseMasterDataError([
      {
        schema: 'contact',
        errors: [
          { ErrorType: 'required', SchemaId: '#', Value: ['name'] },
          { ErrorType: 'required', SchemaId: '#/properties/address', Value: ['street'] },
          { ErrorType: 'pattern', SchemaId: '#/properties/phone' },
        ] as any,
      },
    ])

    expect(Object.keys(record).sort()).toEqual([
      '#/properties/address/properties/street',
      '#/properties/name',
      '#/properties/phone',
    ])
  })

  it('returns empty for no errors', () => {
    expect(parseMasterDataError(undefined)).toEqual({})
    expect(parseMasterDataError([])).toEqual({})
  })
})
