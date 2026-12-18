import { SchemaCache } from '../../logic/schemaCache'
import { compileValidator, retainedSchemaCount } from '../../logic/validator'

describe('compileValidator', () => {
  it('does not let Ajv retain compiled schemas', () => {
    const before = retainedSchemaCount()

    for (let i = 0; i < 25; i++) {
      const validator = compileValidator({
        type: 'object',
        properties: { name: { type: 'string' } },
      })

      expect(validator?.({ name: 'a' })).toBe(true)
    }

    expect(retainedSchemaCount()).toBe(before)
  })

  it('does not retain nested $id registrations', () => {
    const before = retainedSchemaCount()

    for (let i = 0; i < 10; i++) {
      const validator = compileValidator({
        type: 'object',
        definitions: { a: { $id: `nested${i}`, type: 'string' } },
        properties: { name: { $ref: `nested${i}` } },
      })

      expect(validator?.({ name: 'a' })).toBe(true)
      expect(validator?.({ name: 1 })).toBe(false)
    }

    expect(retainedSchemaCount()).toBe(before)
  })

  it('returns null for a schema that does not compile', () => {
    expect(
      compileValidator({ properties: { a: { type: 'string', pattern: '(' } } })
    ).toBeNull()
  })
})

describe('SchemaCache', () => {
  it('refreshing a key does not evict another one', () => {
    const cache = new SchemaCache()
    const schema = { type: 'object', properties: {} }

    cache.setAllowed('a', schema)
    cache.setAllowed('b', schema)
    cache.setAllowed('a', schema)

    expect(cache.get('a')).toBeDefined()
    expect(cache.get('b')).toBeDefined()
  })

  it('evicts by schema weight, not only by count', () => {
    const cache = new SchemaCache()
    const big = {
      type: 'object',
      properties: Object.fromEntries(
        Array.from({ length: 4000 }, (_, i) => [`field${i}`, { type: 'string', maxLength: 100 }])
      ),
    }
    const weight = JSON.stringify(big).length
    const fits = Math.floor(2_000_000 / weight)

    for (let i = 0; i < fits + 3; i++) {
      cache.setAllowed(`k${i}`, big)
    }

    expect(cache.weight).toBeLessThanOrEqual(2_000_000)
    expect(cache.get('k0')).toBeUndefined()
    expect(cache.get(`k${fits + 2}`)).toBeDefined()
  })

  it('does not compile or cache a schema that is too big', () => {
    const cache = new SchemaCache()
    const huge = {
      type: 'object',
      properties: Object.fromEntries(
        Array.from({ length: 12000 }, (_, i) => [`field${i}`, { type: 'string', maxLength: 100 }])
      ),
    }
    const entry = cache.setAllowed('huge', huge)

    expect(entry).toMatchObject({ allowed: true, validator: null })
    expect(cache.get('huge')).toBeUndefined()
    expect(cache.weight).toBe(0)
  })

  it('keeps refusals from evicting compiled schemas', () => {
    const cache = new SchemaCache()

    cache.setAllowed('ok', { type: 'object', properties: {} })

    for (let i = 0; i < 1500; i++) {
      cache.setRefused(`probe${i}`)
    }

    expect(cache.get('ok')).toBeDefined()
    expect(cache.get('probe0')).toBeUndefined()
    expect(cache.get('probe1499')).toEqual({ allowed: false })
  })

  it('drops expired entries when making room', () => {
    let now = 0
    const cache = new SchemaCache(() => now)

    cache.setAllowed('old', { type: 'object', properties: {} })
    const before = cache.weight

    now = 61 * 1000
    cache.setAllowed('new', { type: 'object', properties: {} })

    expect(cache.weight).toBe(before)
    expect(cache.get('old')).toBeUndefined()
  })

  it('expires entries after the TTL', () => {
    let now = 0
    const cache = new SchemaCache(() => now)

    cache.setRefused('a')
    expect(cache.get('a')).toEqual({ allowed: false })
    now = 61 * 1000
    expect(cache.get('a')).toBeUndefined()
  })
})
