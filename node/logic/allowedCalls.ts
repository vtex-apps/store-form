const CREATE_PATH = /^\/api\/dataentities\/(?!\.+\/)[A-Za-z0-9_.%-]{1,300}\/documents$/

/*
 * The app token carries full Master Data access (no write-only policy exists),
 * so the only authenticated call this service may ever make is a document
 * creation. Everything else is refused here, before the request is built.
 */
export const assertCreateOnly = (method: string, path: string) => {
  if (method.toUpperCase() !== 'POST' || !CREATE_PATH.test(path)) {
    throw new Error('Authenticated Master Data calls are limited to document creation')
  }
}
