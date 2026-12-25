// Shared error type for the persistent store and its cross-process lock.
// Kept in its own module so the lock can throw the exact class that
// store.js re-exports and routes.js / index.js compare with instanceof.

export class StoreError extends Error {
  constructor(code, message, status = 400, details = null) {
    super(message)
    this.name = 'StoreError'
    this.code = code
    this.status = status
    this.details = details
  }
}
