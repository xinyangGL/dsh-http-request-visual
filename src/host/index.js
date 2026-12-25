// dsh-http-request-visual — host half.
//
// Registers four agent tools and the local web routes. Everything they call
// goes through the same service/flows/engine layer as the UI and CLI.

import { loadStore } from './store.js'
import { createHandler } from './routes.js'
import { assertSupportedOutputSchema, sanitizeOutput, validateOutput } from './output-contract.js'
import { CLIENT_ID, ROUTE_PREFIX, VERSION } from './version.js'
import { makeSendTool } from './tools/send.js'
import { makeAssetsTool } from './tools/assets.js'
import { makeRunTool } from './tools/run.js'
import { makeHistoryTool } from './tools/history.js'

export const name = CLIENT_ID
export const inject = ['tools']

function withOutputContract(tool) {
  assertSupportedOutputSchema(tool.output.schema)
  const execute = tool.execute
  const repaired = new Set()
  const strict = process.env.DSH_HTTP_VISUAL_STRICT_OUTPUT === '1'
  tool.execute = async (args, exec) => {
    const value = sanitizeOutput(await execute.call(tool, args, exec), {
      strict,
      onRepair(info) {
        const key = info.path + '|' + info.kind
        if (repaired.has(key)) return
        repaired.add(key)
        console.warn('[dsh-http-request-visual] ' + tool.name + ' output repaired at ' + info.path + ': ' + info.kind)
      },
    })
    // The declared contract used to be documentation only. Check it at the
    // boundary so a schema that drifted from the real shape shows up in logs
    // instead of surprising the agent; strict mode turns it into a failure.
    let violations = []
    try {
      violations = validateOutput(value, tool.output.schema)
    } catch (error) {
      violations = ['validator crashed: ' + (error && error.message ? error.message : String(error))]
    }
    if (violations.length > 0) {
      const detail = violations.slice(0, 5).join('; ')
      console.warn('[dsh-http-request-visual] ' + tool.name + ' output violates its schema: ' + detail)
      if (strict) throw new Error(tool.name + ' output violates its schema: ' + detail)
    }
    return value
  }
  return tool
}

export function apply(ctx) {
  try {
    loadStore()
  } catch {
    /* activation must not fail because of a malformed store */
  }

  ctx.effect(() => {
    const register = (tool) => ctx.tools.register(withOutputContract(tool))
    const disposeSend = register(makeSendTool(ctx))
    const disposeAssets = register(makeAssetsTool(ctx))
    const disposeRun = register(makeRunTool(ctx))
    const disposeHistory = register(makeHistoryTool(ctx))
    return () => {
      for (const dispose of [disposeSend, disposeAssets, disposeRun, disposeHistory]) {
        if (typeof dispose === 'function') dispose()
      }
    }
  }, 'dsh-http-request-visual: agent tools')

  ctx.inject(['webServer'], (scoped) => {
    scoped.effect(
      () =>
        scoped.webServer.register({
          kind: 'prefix',
          path: ROUTE_PREFIX,
          handler: createHandler({ version: VERSION }),
        }),
      'dsh-http-request-visual: web routes',
    )
  })
}
