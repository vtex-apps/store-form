/* Fixed one-minute window per account, per replica. */
export class AccountLimiter {
  private windows = new Map<string, { start: number; count: number }>()

  private lastPrune = 0

  constructor(
    private limit: number,
    private now: () => number = Date.now
  ) {}

  public allow(account: string): boolean {
    const now = this.now()
    const current = this.windows.get(account)

    if (!current || now - current.start >= 60 * 1000) {
      this.windows.set(account, { start: now, count: 1 })
      this.prune(now)

      return true
    }

    if (current.count >= this.limit) {
      return false
    }

    current.count++

    return true
  }

  private prune(now: number) {
    if (this.windows.size < 1000 || now - this.lastPrune < 60 * 1000) {
      return
    }

    this.lastPrune = now

    this.windows.forEach((value, key) => {
      if (now - value.start >= 60 * 1000) {
        this.windows.delete(key)
      }
    })
  }
}
