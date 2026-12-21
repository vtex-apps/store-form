import { SchemaCache } from '../../logic/schemaCache'
import { compileValidator, validateDocument } from '../../logic/validator'

describe('compileValidator', () => {
  /* Needs `--expose-gc` (see the test script); skipped when gc is unavailable. */
  const itWithGc = global.gc ? it : it.skip

  itWithGc('does not retain compiled validators once they are dropped', () => {
    const schema = {
      type: 'object',
      definitions: { a: { $id: 'nested', type: 'string' } },
      properties: Object.fromEntries(
        Array.from({ length: 200 }, (_, i) => [`f${i}`, { type: 'string', maxLength: 50 }])
      ),
    }

    global.gc?.()
    const before = process.memoryUsage().heapUsed

    for (let i = 0; i < 100; i++) {
      expect(compileValidator(schema)?.({ f1: 'a' })).toBe(true)
    }

    global.gc?.()
    /* A shared Ajv instance retained ~0.2 MB per compile here (~20 MB total). */
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(8 * 1024 * 1024)
  })

  it('stops a catastrophic pattern instead of hanging the worker', () => {
    const validator = compileValidator({
      type: 'object',
      properties: { x: { type: 'string', pattern: '^(a+)+$' } },
    })
    const started = Date.now()

    expect(() =>
      validateDocument(validator!, { x: `${'a'.repeat(32)}!` })
    ).toThrow()
    expect(Date.now() - started).toBeLessThan(2000)
    expect(validateDocument(validator!, { x: 'aaa' })).toEqual([])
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
