import { MasterDataClient } from '../../clients/masterData'
import { assertCreateOnly } from '../../logic/allowedCalls'

describe('assertCreateOnly', () => {
  it('allows only POST to a document collection', () => {
    expect(() => assertCreateOnly('POST', '/dataentities/FC/documents')).not.toThrow()
    expect(() => assertCreateOnly('post', '/dataentities/my-entity/documents')).not.toThrow()
  })

  it.each([
    ['GET', '/dataentities/FC/documents'],
    ['PUT', '/dataentities/FC/documents'],
    ['PATCH', '/dataentities/FC/documents'],
    ['DELETE', '/dataentities/FC/documents'],
    ['POST', '/dataentities/FC/documents/123'],
    ['POST', '/dataentities/FC/search'],
    ['POST', '/dataentities/FC/documents/search'],
    ['POST', '/dataentities/../documents'],
    ['POST', '/dataentities/FC/../documents'],
    ['POST', '/dataentities/FC/schemas/x/documents'],
    ['POST', '/other/FC/documents'],
  ])('refuses %s %s', (method, path) => {
    expect(() => assertCreateOnly(method, path)).toThrow()
  })
})

describe('MasterDataClient', () => {
  it('exposes only schema read and document creation', () => {
    const client = new MasterDataClient({ account: 'acc', authToken: 't' } as any)
    const own = Object.getOwnPropertyNames(client).filter(
      name => typeof (client as any)[name] === 'function'
    )

    expect(own.sort()).toEqual(['createDocument', 'getPublicSchema'])
  })

  it('sends the same Accept variant as store-graphql on both calls', async () => {
    const client = new MasterDataClient({ account: 'acc', authToken: 't' } as any)

    expect((client as any).http.defaultHeaders?.Accept ?? (client as any).options?.headers?.Accept)
      .toBe('application/vnd.vtex.ds.v10+json')
  })

  it('refuses to send a creation with a path-traversal entity', async () => {
    const client = new MasterDataClient({ account: 'acc', authToken: 't' } as any)
    const postRaw = jest.fn()

    ;(client as any).http = { postRaw }

    await expect(client.createDocument('..', 's', {})).rejects.toThrow()
    expect(postRaw).not.toHaveBeenCalled()
  })

  it('sends the token only on the creation call', async () => {
    const client = new MasterDataClient({ account: 'acc', authToken: 'secret' } as any)
    const getRaw = jest.fn().mockResolvedValue({ status: 200, data: {} })
    const postRaw = jest.fn().mockResolvedValue({ status: 201, data: {} })

    ;(client as any).http = { getRaw, postRaw }

    await client.getPublicSchema('FC', 's')
    await client.createDocument('FC', 's', {})

    expect(JSON.stringify(getRaw.mock.calls)).not.toContain('secret')
    expect(postRaw.mock.calls[0][2].headers.VtexIdclientAutCookie).toBe('secret')
    expect(postRaw.mock.calls[0][0]).toBe('/dataentities/FC/documents?_schema=s')
  })
})
