import { readFileSync } from 'node:fs'

const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))

export const VERSION = packageJson.version
export const CLIENT_ID = 'http-request-visual'
export const ROUTE_PREFIX = '/api/dsh-http-visual'
