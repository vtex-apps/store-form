import { AllowedFormsCache, parseAllowedForms } from '../../logic/allowedForms'

describe('parseAllowedForms', () => {
  it('lists valid pairs and matches them exactly', () => {
    const list = parseAllowedForms({
      allowedForms: [
        { entity: 'FC', schema: 'contact-v1' },
        { entity: ' AS ', schema: ' x ' },
      ],
    })

    expect(list.malformed).toBe(0)
    expect(list.has('FC', 'contact-v1')).toBe(true)
    expect(list.has('AS', 'x')).toBe(true)
    expect(list.has('fc', 'contact-v1')).toBe(false)
    expect(list.has('FC', 'contact')).toBe(false)
    expect(list.has('FC', 'x')).toBe(false)
  })

  it.each([undefined, null, {}, 'x', [], { allowedForms: [] }, { allowedForms: null }])(
    'refuses everything for %j',
    settings => {
      expect(parseAllowedForms(settings).has('FC', 'contact')).toBe(false)
    }
  )

  it('ignores malformed entries and counts them, never widening the list', () => {
    const list = parseAllowedForms({
      allowedForms: [
        { entity: 'FC' },
        { schema: 'contact' },
        { entity: '', schema: '' },
        { entity: '*', schema: '*' },
        { entity: 'F/C', schema: 'contact' },
        { entity: '..', schema: 'contact' },
        { entity: 1, schema: 2 },
        null,
        'FC/contact',
        { entity: 'FC', schema: 'contact' },
      ],
    })

    expect(list.malformed).toBe(9)
    expect(list.has('FC', 'contact')).toBe(true)
    expect(list.has('*', '*')).toBe(false)
  })

  it('counts a non-array list as malformed and allows nothing', () => {
    const list = parseAllowedForms({ allowedForms: '*' })

    expect(list.malformed).toBe(1)
    expect(list.has('FC', 'contact')).toBe(false)
  })
})

describe('AllowedFormsCache', () => {
  const list = parseAllowedForms({ allowedForms: [{ entity: 'FC', schema: 'a' }] })

  it('loads once within the TTL and again after it', async () => {
    let now = 0
    const cache = new AllowedFormsCache(1000, () => now)
    const load = jest.fn().mockResolvedValue(list)

    await cache.get('k', load)
    await cache.get('k', load)
    expect(load).toHaveBeenCalledTimes(1)

    now = 1001
    await cache.get('k', load)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('shares one load between concurrent callers', async () => {
    const cache = new AllowedFormsCache()
    const load = jest.fn().mockResolvedValue(list)

    await Promise.all([cache.get('k', load), cache.get('k', load)])
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('does not cache a failure', async () => {
    const cache = new AllowedFormsCache()
    const load = jest
      .fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue(list)

    await expect(cache.get('k', load)).rejects.toThrow('down')
    expect(await cache.get('k', load)).toBe(list)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('keeps accounts and workspaces apart', async () => {
    const cache = new AllowedFormsCache()
    const load = jest.fn().mockResolvedValue(list)

    await cache.get('a:master', load)
    await cache.get('a:dev', load)
    expect(load).toHaveBeenCalledTimes(2)
  })
})
