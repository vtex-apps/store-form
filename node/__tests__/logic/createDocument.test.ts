import { AccountLimiter } from '../../logic/accountLimiter'
import {
  checkAccountLimit,
  createDocument,
  Deps,
  MasterDataLike,
} from '../../logic/createDocument'
import { parseAllowedForms } from '../../logic/allowedForms'
import { SchemaCache } from '../../logic/schemaCache'

const schema = {
  $schema: 'http://json-schema.org/draft-04/schema#',
  type: 'object',
  required: ['name', 'email'],
  properties: {
    name: { type: 'string', maxLength: 10 },
    email: { type: 'string', format: 'email' },
    reason: { type: 'string', enum: ['a', 'b'] },
    age: { type: 'integer', minimum: 18 },
    address: {
      type: 'object',
      required: ['street'],
      properties: { street: { type: 'string' } },
    },
  },
  'v-security': { publicJsonSchema: true },
}

const valid = { name: 'Ana', email: 'ana@vtex.com' }

const allowed = (...pairs: Array<[string, string]>) =>
  parseAllowedForms({
    allowedForms: pairs.map(([entity, schema]) => ({ entity, schema })),
  })

const setup = (
  overrides: Partial<MasterDataLike> = {},
  mode?: 'block',
  getAllowedForms: Deps['getAllowedForms'] = () =>
    Promise.resolve(allowed(['FC', 'contact']))
) => {
  const masterData = {
    getPublicSchema: jest.fn().mockResolvedValue({ status: 200, data: schema }),
    createDocument: jest
      .fn()
      .mockResolvedValue({ status: 201, data: { Id: 'abc' } }),
    ...overrides,
  }

  const deps: Deps = {
    account: 'acc',
    getAllowedForms,
    masterData,
    cache: new SchemaCache(),
    mode,
  }

  return { deps, masterData }
}

const send = (deps: Deps, document: Record<string, unknown>, entity = 'FC') =>
  createDocument(deps, { entity, schema: 'contact', document })

describe('createDocument', () => {
  it('creates a valid document', async () => {
    const { deps, masterData } = setup()
    const out = await send(deps, valid)

    expect(out).toMatchObject({ status: 201, body: { id: 'abc' }, result: 'created' })
    expect(masterData.createDocument).toHaveBeenCalledWith('FC', 'contact', valid)
  })

  it.each(['CL', 'ad', 'Cl'])('refuses entity %s without calling Master Data', async entity => {
    const { deps, masterData } = setup()
    const out = await send(deps, valid, entity)

    expect(out).toMatchObject({ status: 403, body: { code: 'ENTITY_NOT_ALLOWED' } })
    expect(masterData.getPublicSchema).not.toHaveBeenCalled()
  })

  describe('allowlist', () => {
    it.each([
      ['another entity', 'AS', 'contact'],
      ['another schema of a listed entity', 'FC', 'other'],
      ['different case', 'fc', 'contact'],
    ])('refuses %s without calling Master Data', async (_label, entity, formSchema) => {
      const { deps, masterData } = setup()
      const out = await createDocument(deps, { entity, schema: formSchema, document: valid })

      expect(out).toMatchObject({
        status: 403,
        body: { code: 'FORM_NOT_ALLOWED' },
        result: 'form_not_allowed',
        details: { entity, schema: formSchema, reason: 'not_in_allowlist' },
      })
      expect(masterData.getPublicSchema).not.toHaveBeenCalled()
      expect(masterData.createDocument).not.toHaveBeenCalled()
    })

    it('refuses everything when the list is empty or absent', async () => {
      for (const settings of [undefined, {}, { allowedForms: [] }]) {
        const { deps, masterData } = setup({}, undefined, () =>
          Promise.resolve(parseAllowedForms(settings))
        )

        expect(await send(deps, valid)).toMatchObject({ status: 403, body: { code: 'FORM_NOT_ALLOWED' } })
        expect(masterData.createDocument).not.toHaveBeenCalled()
      }
    })

    it('still refuses a blocked entity that is listed', async () => {
      const { deps, masterData } = setup({}, undefined, () =>
        Promise.resolve(allowed(['CL', 'contact']))
      )

      expect(await send(deps, valid, 'CL')).toMatchObject({ status: 403, body: { code: 'ENTITY_NOT_ALLOWED' } })
      expect(masterData.getPublicSchema).not.toHaveBeenCalled()
    })

    it('fails closed with 502 when the settings cannot be read', async () => {
      const { deps, masterData } = setup({}, undefined, () => Promise.reject(new Error('down')))

      expect(await send(deps, valid)).toMatchObject({
        status: 502,
        body: { code: 'UPSTREAM_ERROR' },
        details: { step: 'settings' },
      })
      expect(masterData.createDocument).not.toHaveBeenCalled()
    })

    it('keeps the schema checks for a listed form', async () => {
      const { deps, masterData } = setup()

      expect(await send(deps, { ...valid, extra: 1 })).toMatchObject({ status: 400, body: { code: 'FIELD_NOT_ALLOWED' } })
      expect(masterData.createDocument).not.toHaveBeenCalled()
    })
  })

  it.each([403, 404])('refuses a schema when /public returns %s and caches it', async status => {
    const { deps, masterData } = setup({
      getPublicSchema: jest.fn().mockResolvedValue({ status, data: {} }),
    })

    expect(await send(deps, valid)).toMatchObject({ status: 403, body: { code: 'FORM_NOT_ALLOWED' } })
    await send(deps, valid)
    expect(masterData.getPublicSchema).toHaveBeenCalledTimes(1)
    expect(masterData.createDocument).not.toHaveBeenCalled()
  })

  it.each([500, 429])('returns 502 and does not cache when /public returns %s', async status => {
    const { deps, masterData } = setup({
      getPublicSchema: jest.fn().mockResolvedValue({ status, data: {} }),
    })

    expect(await send(deps, valid)).toMatchObject({ status: 502, body: { code: 'UPSTREAM_ERROR' } })
    await send(deps, valid)
    expect(masterData.getPublicSchema).toHaveBeenCalledTimes(2)
  })

  it('returns 502 when reading the schema times out', async () => {
    const { deps } = setup({
      getPublicSchema: jest.fn().mockRejectedValue(new Error('timeout')),
    })

    expect(await send(deps, valid)).toMatchObject({ status: 502 })
  })

  it('caches an allowed schema between calls', async () => {
    const { deps, masterData } = setup()

    await send(deps, valid)
    await send(deps, valid)
    expect(masterData.getPublicSchema).toHaveBeenCalledTimes(1)
  })

  it('refuses keys outside properties, id, and nested extras', async () => {
    const { deps, masterData } = setup()

    for (const doc of [
      { ...valid, extra: 1 },
      { ...valid, id: 'x' },
      { ...valid, address: { street: 's', extra: 1 } },
    ]) {
      expect(await send(deps, doc)).toMatchObject({ status: 400, body: { code: 'FIELD_NOT_ALLOWED' } })
    }

    expect(masterData.createDocument).not.toHaveBeenCalled()
  })

  it('refuses a malformed body', async () => {
    const { deps } = setup()

    for (const body of [null, 'x', { entity: 'FC' }, { entity: 'F/C', schema: 's', document: {} }, { entity: '..', schema: 's', document: {} }, { entity: 'FC', schema: '.', document: {} }, { entity: 'FC', schema: 's', document: [] }]) {
      expect(await createDocument(deps, body)).toMatchObject({ status: 400, body: { code: 'FIELD_NOT_ALLOWED' } })
    }
  })

  it('blocks invalid documents with Master Data shaped errors in block mode', async () => {
    const { deps, masterData } = setup({}, 'block')
    const out = await send(deps, { email: 'nope', reason: 'z', age: 10, address: {} })

    expect(out.status).toBe(400)

    const errors = (out.body as any).errors[0].errors
    const byType = (t: string) => errors.filter((e: any) => e.ErrorType === t)

    expect(byType('required').map((e: any) => [e.SchemaId, e.Value])).toEqual(
      expect.arrayContaining([
        ['#', ['name']],
        ['#/properties/address', ['street']],
      ])
    )
    expect(byType('format')[0].SchemaId).toBe('#/properties/email')
    expect(byType('enum')[0].SchemaId).toBe('#/properties/reason')
    expect(byType('minimum')[0].SchemaId).toBe('#/properties/age')
    expect(JSON.stringify(out.body)).not.toContain('nope')
    expect(masterData.createDocument).not.toHaveBeenCalled()
  })

  it('validates type and maxLength', async () => {
    const { deps } = setup({}, 'block')
    const out = await send(deps, { name: 'x'.repeat(11), email: 'a@b.co', age: 'x' })
    const types = (out.body as any).errors[0].errors.map((e: any) => e.ErrorType)

    expect(types).toEqual(expect.arrayContaining(['maxLength', 'type']))
  })

  it('writes anyway in observe mode and flags the divergence', async () => {
    const { deps, masterData } = setup()
    const out = await send(deps, { email: 'ana@vtex.com' })

    expect(out).toMatchObject({ status: 201, result: 'created', divergent: true })
    expect(masterData.createDocument).toHaveBeenCalled()
  })

  it('passes through Master Data 400s without echoing values', async () => {
    const { deps } = setup({
      createDocument: jest.fn().mockResolvedValue({
        status: 400,
        data: { errors: [{ schema: 'contact', errors: [{ ErrorType: 'format', Path: 'dob', SchemaId: '#/properties/dob', Message: 'bad value 1234', Value: '1234' }] }] },
      }),
    })
    const out = await send(deps, valid)

    expect(out.status).toBe(400)
    expect(JSON.stringify(out.body)).not.toContain('1234')
    expect((out.body as any).errors[0].errors[0].SchemaId).toBe('#/properties/dob')
  })

  it('returns empty errors for a 400 without a list', async () => {
    const { deps } = setup({
      createDocument: jest.fn().mockResolvedValue({ status: 400, data: 'Invalid date' }),
    })

    expect(await send(deps, valid)).toMatchObject({ status: 400, body: { errors: [] } })
  })

  it.each([
    [401, 503, 'CREDENTIAL_REJECTED'],
    [403, 503, 'CREDENTIAL_REJECTED'],
    [429, 429, 'RATE_LIMITED'],
    [500, 502, 'UPSTREAM_ERROR'],
    [404, 502, 'UPSTREAM_ERROR'],
  ])('maps Master Data %s on create to %s', async (upstream, status, code) => {
    const { deps } = setup({
      createDocument: jest.fn().mockResolvedValue({ status: upstream, data: {} }),
    })

    expect(await send(deps, valid)).toMatchObject({ status, body: { code } })
  })

  it('returns 502 when create throws', async () => {
    const { deps } = setup({ createDocument: jest.fn().mockRejectedValue(new Error('x')) })

    expect(await send(deps, valid)).toMatchObject({ status: 502 })
  })

  it('rate limits per account', () => {
    const limiter = new AccountLimiter(1)

    expect(checkAccountLimit(limiter, 'acc')).toBeNull()
    expect(checkAccountLimit(limiter, 'acc')).toMatchObject({
      status: 429,
      body: { code: 'RATE_LIMITED' },
    })
    expect(checkAccountLimit(limiter, 'other')).toBeNull()
  })

  it('refuses undeclared keys inside array items', async () => {
    const withArray = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        tags: {
          type: 'array',
          items: { type: 'object', properties: { label: { type: 'string' } } },
        },
      },
    }
    const { deps, masterData } = setup({
      getPublicSchema: jest.fn().mockResolvedValue({ status: 200, data: withArray }),
    })

    expect(
      await send(deps, { name: 'a', tags: [{ label: 'x' }, { label: 'y', id: 'z' }] })
    ).toMatchObject({ status: 400, body: { code: 'FIELD_NOT_ALLOWED' } })
    expect(masterData.createDocument).not.toHaveBeenCalled()

    expect(await send(deps, { name: 'a', tags: [{ label: 'x' }, 'text'] })).toMatchObject({
      status: 201,
    })
  })

  it('refuses hostile nesting instead of overflowing the stack', async () => {
    const withArray = {
      type: 'object',
      properties: { tags: { type: 'array' } },
    }
    const { deps, masterData } = setup({
      getPublicSchema: jest.fn().mockResolvedValue({ status: 200, data: withArray }),
    })
    const nested = JSON.parse(`${'['.repeat(50000)}${']'.repeat(50000)}`)

    expect(await send(deps, { tags: nested })).toMatchObject({
      status: 400,
      body: { code: 'FIELD_NOT_ALLOWED' },
    })
    expect(masterData.createDocument).not.toHaveBeenCalled()
  })

  it('refuses an id key whatever its case, even when the schema declares it', async () => {
    const { deps, masterData } = setup({
      getPublicSchema: jest.fn().mockResolvedValue({
        status: 200,
        data: { type: 'object', properties: { Id: { type: 'string' } } },
      }),
    })

    expect(await send(deps, { Id: 'x' })).toMatchObject({ status: 400 })
    expect(masterData.createDocument).not.toHaveBeenCalled()
  })

  it('writes and flags the document when validation is interrupted', async () => {
    const { deps, masterData } = setup({
      getPublicSchema: jest.fn().mockResolvedValue({
        status: 200,
        data: {
          type: 'object',
          properties: { name: { type: 'string', pattern: '^(a+)+$' } },
        },
      }),
    })
    const out = await send(deps, { name: `${'a'.repeat(32)}!` })

    expect(out).toMatchObject({ status: 201, validatorUnavailable: true })
    expect(masterData.createDocument).toHaveBeenCalledTimes(1)

    /* The hostile validator is switched off, so the next request does not stall again. */
    const started = Date.now()
    const again = await send(deps, { name: `${'a'.repeat(32)}!` })

    expect(again).toMatchObject({ status: 201, validatorUnavailable: true })
    expect(Date.now() - started).toBeLessThan(50)
  })

  it('shares one schema load between concurrent misses', async () => {
    const { deps, masterData } = setup()

    await Promise.all([send(deps, valid), send(deps, valid), send(deps, valid)])
    expect(masterData.getPublicSchema).toHaveBeenCalledTimes(1)
    expect(deps.cache.inflight.size).toBe(0)
  })

  it('caps the key names written to the log', async () => {
    const { deps } = setup()
    const extras = Object.fromEntries(
      Array.from({ length: 50 }, (_, i) => [`${'k'.repeat(300)}${i}`, 1])
    )
    const out = await send(deps, { ...valid, ...extras })
    const details = out.details as { fields: string[]; fieldCount: number }

    expect(details.fieldCount).toBe(50)
    expect(details.fields).toHaveLength(20)
    expect(details.fields.every(f => f.length <= 100)).toBe(true)
  })

  it('flags a write that had no validator', async () => {
    const { deps } = setup({
      getPublicSchema: jest.fn().mockResolvedValue({
        status: 200,
        data: { type: 'object', properties: { name: { type: 'string', pattern: '(' } } },
      }),
    })

    expect(await send(deps, { name: 'a' })).toMatchObject({
      status: 201,
      validatorUnavailable: true,
    })
  })

  it('never calls Master Data with an id key', async () => {
    const { deps, masterData } = setup()

    await send(deps, { ...valid, id: 'hijack' })
    expect(masterData.createDocument).not.toHaveBeenCalled()
  })
})
