/**
 * Print the system-prompt sections the model would see with this plugin enabled.
 *
 * Guidance registered inside a child scope stands in for the agent preset, which
 * is where the shipped tool plugins mount.
 *
 * Run: node --import tsx/esm scripts/preview.mts
 */

import { Context } from '@deepseek-ai/cordis'
import { createScope, scopeOf } from '@deepseek-ai/dsh-scope'
import type { Scope } from '@deepseek-ai/dsh-scope'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import plugin from '../lib/index.js'
import { BUILTIN } from '../lib/texts.js'

const ctx = new Context()
await ctx.plugin(PersistedSessionDataService)
await ctx.plugin(SessionProjectionRegistry)
await ctx.plugin(SystemPrompt, { includeHarnessIdentity: false })

/** The section order each shipped tool registers its guidance at. */
const ORDERS = { 'tool:read': 'TOOL_READ', 'tool:grep': 'TOOL_GREP', 'tool:edit': 'TOOL_EDIT', 'tool:lsp': 'TOOL_LSP' } as const

let scope!: Scope
await ctx.plugin(Object.assign((inner: Context) => { scope = createScope(inner, { name: 'agent-preset' }) },
  { inject: ['systemPrompt'] }))
for (const [name, text] of Object.entries(BUILTIN)) {
  const order = scope.ctx.systemPrompt.getSectionOrder(ORDERS[name as keyof typeof ORDERS])
  scope.ctx.systemPrompt.section({ name, order, text })
}

await ctx.plugin(plugin)
const assembly = await ctx.systemPrompt.assemble({ scope: scopeOf(scope.ctx) })
for (const section of assembly.sections.filter(entry => entry.text.trim() !== '')) {
  console.log(`\n=== ${section.name} (order ${section.order}) ===\n`)
  console.log(section.text)
}
await ctx.fiber.dispose()
