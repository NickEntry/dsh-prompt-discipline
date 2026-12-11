/**
 * Integration checks against the real system-prompt service: the plugin wins over
 * guidance registered inside a nearer (agent preset) scope, which a root-scope
 * section registration cannot do.
 *
 * Run: node --import tsx/esm --test test/integration.spec.mts
 */

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, describe, it } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { createScope, scopeOf } from '@deepseek-ai/dsh-scope'
import type { Scope } from '@deepseek-ai/dsh-scope'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import type { PromptAssembly } from '@deepseek-ai/dsh-system-prompt'
import plugin, { describeApplication, resolveSettings } from '../lib/index.js'
import { mergeConfig } from '../lib/config-file.js'
import { annotateReadResult, withIncompleteNotice } from '../lib/read-notice.js'
import { BUILTIN, DISCIPLINE_ORDER, DISCIPLINE_SECTION, DISCIPLINE_TEXT, REPLACEMENT } from '../lib/texts.js'

const contexts: Context[] = []
const scratch: string[] = []
after(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true })
})

interface Mounted {
  ctx: Context
  scope: Scope
  scopeKey: NonNullable<ReturnType<typeof scopeOf>>
  configPath: string
  rpc: {
    channel?: string
    handler?: (endpoint: string, payload: unknown, signal: unknown, peer: unknown) => any
  }
}

/** A per-test settings file path; the plugin must never read the developer's own `~/.dsh` copy. */
function scratchConfigPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'prompt-discipline-'))
  scratch.push(dir)
  return join(dir, 'config.json')
}

/** Mount the service, mint a scope that stands in for the agent preset, and register built-in guidance inside it. */
async function mount(options: {
  sections?: Record<string, string>
  pluginConfig?: Record<string, unknown> | false
  configPath?: string
  withConnection?: boolean
  /** Omit to reproduce the real "RPC channels require a WebServer" registration failure. */
  withWebServer?: boolean
} = {}): Promise<Mounted> {
  const ctx = new Context()
  contexts.push(ctx)
  const configPath = options.configPath ?? scratchConfigPath()
  const rpc: Mounted['rpc'] = {}
  // `connection.rpc` resolves its route against the reading context, so the
  // channel needs the server in the same inject list; provide it unless the
  // caller is testing exactly that absence.
  if (options.withConnection === true && options.withWebServer !== false) {
    ctx.provide('webServer', {})
  }
  if (options.withConnection === true) {
    ctx.provide('connection', {
      rpc: {
        handle: (channel: string, handler: Mounted['rpc']['handler']) => {
          rpc.channel = channel
          rpc.handler = handler
          return () => {}
        },
      },
    })
  }
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt, { includeHarnessIdentity: false })

  let scope!: Scope
  await ctx.plugin(Object.assign((inner: Context) => { scope = createScope(inner, { name: 'agent-preset' }) },
    { inject: ['systemPrompt'] }))

  for (const [name, text] of Object.entries(options.sections ?? BUILTIN)) {
    scope.ctx.systemPrompt.section({ name, order: scope.ctx.systemPrompt.getSectionOrder('TOOL_READ'), text })
  }

  if (options.pluginConfig !== false) {
    await ctx.plugin(plugin, { configPath, ...options.pluginConfig ?? {} })
  }
  const scopeKey = scopeOf(scope.ctx)
  assert.ok(scopeKey !== undefined)
  return { ctx, scope, scopeKey, configPath, rpc }
}

async function assemble(mounted: Mounted): Promise<Map<string, string>> {
  const assembly: PromptAssembly = await mounted.ctx.systemPrompt.assemble({ scope: mounted.scopeKey })
  return new Map(assembly.sections.map(section => [section.name, section.text]))
}

describe('built-in guidance is replaced in a nearer scope', () => {
  it('leaves the shipped text alone without the plugin', async () => {
    const mounted = await mount({ pluginConfig: false })
    const sections = await assemble(mounted)
    assert.equal(sections.get('tool:read'), BUILTIN['tool:read'])
    assert.equal(sections.get(DISCIPLINE_SECTION), undefined)
  })

  it('replaces each shipped section that is present', async () => {
    const mounted = await mount()
    const sections = await assemble(mounted)
    for (const [name, text] of Object.entries(REPLACEMENT)) {
      assert.equal(sections.get(name), text, `${name} was not replaced`)
    }
  })

  it('adds the discipline section at its canonical order', async () => {
    const mounted = await mount()
    const assembly = await mounted.ctx.systemPrompt.assemble({ scope: mounted.scopeKey })
    const discipline = assembly.sections.find(section => section.name === DISCIPLINE_SECTION)
    assert.ok(discipline !== undefined)
    assert.equal(discipline.order, DISCIPLINE_ORDER)
    assert.equal(discipline.text, DISCIPLINE_TEXT)
    const sorted = [...assembly.sections].sort((a, b) => a.order - b.order || (a.name < b.name ? -1 : 1))
    assert.deepEqual(sorted.map(section => section.name), assembly.sections.map(section => section.name))
  })

  it('does not invent a section for a tool the scope does not offer', async () => {
    const mounted = await mount({ sections: { 'tool:read': BUILTIN['tool:read'] } })
    const sections = await assemble(mounted)
    assert.equal(sections.get('tool:grep'), undefined)
    assert.equal(sections.get('tool:lsp'), undefined)
    assert.equal(sections.get('tool:read'), REPLACEMENT['tool:read'])
  })

  it('leaves reworded text alone while strict matching is on', async () => {
    const mounted = await mount({ sections: { 'tool:edit': 'Some future upstream wording.' } })
    const sections = await assemble(mounted)
    assert.equal(sections.get('tool:edit'), 'Some future upstream wording.')
  })

  it('overwrites reworded text when strict matching is off', async () => {
    const mounted = await mount({ sections: { 'tool:edit': 'Some future upstream wording.' }, pluginConfig: { strict: false } })
    const sections = await assemble(mounted)
    assert.equal(sections.get('tool:edit'), REPLACEMENT['tool:edit'])
  })
})

describe('configuration', () => {
  it('turns a single override off and keeps the rest', async () => {
    const mounted = await mount({ pluginConfig: { overrides: { read: false } } })
    const sections = await assemble(mounted)
    assert.equal(sections.get('tool:read'), BUILTIN['tool:read'])
    assert.equal(sections.get('tool:grep'), REPLACEMENT['tool:grep'])
  })

  it('accepts replacement text per section', async () => {
    const mounted = await mount({ pluginConfig: { overrides: { grep: 'Own the reference set.' } } })
    const sections = await assemble(mounted)
    assert.equal(sections.get('tool:grep'), 'Own the reference set.')
    assert.equal(sections.get('tool:read'), REPLACEMENT['tool:read'])
  })

  it('drops the discipline section on request', async () => {
    const mounted = await mount({ pluginConfig: { discipline: false } })
    const sections = await assemble(mounted)
    assert.equal(sections.get(DISCIPLINE_SECTION), undefined)
    assert.equal(sections.get('tool:read'), REPLACEMENT['tool:read'])
  })

  it('accepts a custom discipline text and order', async () => {
    const mounted = await mount({ pluginConfig: { discipline: { text: 'Read before you write.', order: 900 } } })
    const assembly = await mounted.ctx.systemPrompt.assemble({ scope: mounted.scopeKey })
    const discipline = assembly.sections.find(section => section.name === DISCIPLINE_SECTION)
    assert.equal(discipline?.text, 'Read before you write.')
    assert.equal(discipline?.order, 900)
  })

  it('fails loud on an unknown field', async () => {
    await assert.rejects(mount({ pluginConfig: { override: { read: true } } }), /unknown config field "override"/u)
  })

  it('fails loud on an unknown override key', async () => {
    await assert.rejects(mount({ pluginConfig: { overrides: { readimage: true } } }), /unknown override "readimage"/u)
  })

  it('fails loud on a malformed override value', async () => {
    await assert.rejects(mount({ pluginConfig: { overrides: { read: 1 } } }), /override "read" must be/u)
  })
})

describe('scope behaviour', () => {
  it('applies to the unscoped assembly as well', async () => {
    const mounted = await mount()
    mounted.ctx.systemPrompt.section({ name: 'tool:read', order: 1100, text: BUILTIN['tool:read'] })
    const assembly = await mounted.ctx.systemPrompt.assemble({})
    const read = assembly.sections.find(section => section.name === 'tool:read')
    assert.equal(read?.text, REPLACEMENT['tool:read'])
  })

  it('keeps unrelated sections untouched and preserves contexts', async () => {
    const mounted = await mount()
    mounted.scope.ctx.systemPrompt.section({ name: 'plan:policy', order: 500, text: 'Stay in plan mode.' })
    const assembly = await mounted.ctx.systemPrompt.assemble({ scope: mounted.scopeKey })
    const plan = assembly.sections.find(section => section.name === 'plan:policy')
    assert.equal(plan?.text, 'Stay in plan mode.')
    assert.deepEqual(assembly.contexts, [])
  })
})

/**
 * The match gate compares against the shipped text, so a checkout that rewords
 * its guidance disables the corresponding override. These checks fail loudly
 * when that happens, instead of letting the plugin go quiet.
 */
describe('shipped text this plugin matches', () => {
  const SOURCES = {
    'tool:read': 'packages/fs/tool-fs/src/read.ts',
    'tool:grep': 'packages/fs/tool-fs-search/src/grep.ts',
    'tool:edit': 'packages/fs/tool-fs/src/edit.ts',
    'tool:lsp': 'packages/lsp/tool-lsp/src/index.ts',
  }
  const checkout = fileURLToPath(new URL('../../../', import.meta.url))
  const collapse = (text: string) => text.replace(/'\s*\+\s*'/gu, '').replace(/\s+/gu, ' ')

  for (const [section, relative] of Object.entries(SOURCES)) {
    const path = `${checkout}${relative}`
    let source: string
    try {
      source = readFileSync(path, 'utf8')
    } catch {
      // The plugin can live outside the checkout; the gate then has nothing to check against.
      continue
    }
    it(`${section} still ships the text this plugin matches`, () => {
      assert.ok(collapse(source).includes(collapse(BUILTIN[section as keyof typeof BUILTIN])),
        `${relative} no longer contains the built-in ${section} text; re-read it and update lib/texts.js`)
    })
  }
})

describe('persisted settings', () => {
  it('merges a stored file over the patch config per key', () => {
    const merged = mergeConfig(
      { strict: true, overrides: { read: true, grep: true }, discipline: { enabled: true } },
      { overrides: { read: false }, discipline: false },
    )
    assert.deepEqual(merged.overrides, { read: false, grep: true })
    assert.equal(merged.discipline, false)
    assert.equal(merged.strict, true)
  })

  it('applies a stored file at load time, without touching the plugin config', async () => {
    const path = scratchConfigPath()
    writeFileSync(path, JSON.stringify({ overrides: { read: false } }))
    const mounted = await mount({ configPath: path })
    const sections = await assemble(mounted)
    assert.equal(sections.get('tool:read'), BUILTIN['tool:read'])
    assert.equal(sections.get('tool:grep'), REPLACEMENT['tool:grep'])
  })

  it('falls back to the patch config when the file is not valid JSON', async () => {
    const path = scratchConfigPath()
    writeFileSync(path, '{ not json')
    const mounted = await mount({ configPath: path })
    const sections = await assemble(mounted)
    assert.equal(sections.get('tool:read'), REPLACEMENT['tool:read'])
  })

  it('reports what the last assembly did with each section', () => {
    const settings = resolveSettings({})
    const application = describeApplication([
      { name: 'tool:read', order: 1100, text: REPLACEMENT['tool:read'] },
      { name: 'tool:grep', order: 1500, text: 'reworded upstream' },
    ], settings)
    assert.equal(application.overrides['tool:read'], 'applied')
    assert.equal(application.overrides['tool:grep'], 'unmatched')
    assert.equal(application.overrides['tool:edit'], 'absent')
    assert.equal(application.discipline, 'absent')
  })
})

describe('settings channel', () => {
  const OWNER = { principal: { kind: 'owner' } }

  it('registers on its own channel and answers the owner', async () => {
    const mounted = await mount({ withConnection: true })
    assert.equal(mounted.rpc.channel, '/prompt-discipline')
    const state = mounted.rpc.handler?.('state', {}, undefined, OWNER)
    assert.equal(state.ok, true)
    assert.equal(state.value.settings.overrides.read, true)
    assert.equal(state.value.configPath, mounted.configPath)
  })

  it('does not register without a WebServer in the inject list', async () => {
    // The real service throws "connection: RPC channels require a WebServer"
    // when the reading context cannot see the server; the channel stays absent.
    const mounted = await mount({ withConnection: true, withWebServer: false })
    assert.equal(mounted.rpc.channel, undefined)
  })

  it('refuses a caller that is not the profile owner', async () => {
    const mounted = await mount({ withConnection: true })
    const denied = mounted.rpc.handler?.('state', {}, undefined, { principal: { kind: 'anonymous' } })
    assert.equal(denied.ok, false)
    assert.equal(denied.error.code, 'prompt-discipline/forbidden')
  })

  it('saves through the channel and applies on the next assembly without a reload', async () => {
    const mounted = await mount({ withConnection: true })
    const saved = mounted.rpc.handler?.('save', {
      strict: true,
      overrides: { read: false, grep: true, edit: true, lsp: true },
      discipline: { enabled: false, text: '' },
    }, undefined, OWNER)
    assert.equal(saved.ok, true, saved.error?.message)
    const onDisk = JSON.parse(readFileSync(mounted.configPath, 'utf8'))
    assert.equal(onDisk.overrides.read, false)

    const sections = await assemble(mounted)
    assert.equal(sections.get('tool:read'), BUILTIN['tool:read'])
    assert.equal(sections.get('tool:grep'), REPLACEMENT['tool:grep'])
    assert.equal(sections.get(DISCIPLINE_SECTION), undefined)
  })

  it('resets by removing the file and returning to the patch config', async () => {
    const mounted = await mount({ withConnection: true })
    mounted.rpc.handler?.('save', { overrides: { read: false } }, undefined, OWNER)
    assert.equal(readFileSync(mounted.configPath, 'utf8').length > 0, true)
    const reset = mounted.rpc.handler?.('reset', {}, undefined, OWNER)
    assert.equal(reset.ok, true)
    const sections = await assemble(mounted)
    assert.equal(sections.get('tool:read'), REPLACEMENT['tool:read'])
    assert.throws(() => readFileSync(mounted.configPath, 'utf8'))
  })

  it('rejects a malformed save without writing the file', async () => {
    const mounted = await mount({ withConnection: true })
    const saved = mounted.rpc.handler?.('save', { overrides: { read: 'yes' } }, undefined, OWNER)
    assert.equal(saved.ok, false)
    assert.match(saved.error.message, /must be a boolean/u)
    assert.throws(() => readFileSync(mounted.configPath, 'utf8'))
  })

  it('carries the details key every RPC error envelope requires', async () => {
    // The browser client's zod schema rejects an error without `details`,
    // which surfaces in the panel as "invalid client-request message".
    const mounted = await mount({ withConnection: true })
    const cases = [
      mounted.rpc.handler?.('state', {}, undefined, { principal: { kind: 'anonymous' } }),
      mounted.rpc.handler?.('unknown-endpoint', {}, undefined, OWNER),
      mounted.rpc.handler?.('save', { overrides: { read: 'yes' } }, undefined, OWNER),
    ]
    for (const result of cases) {
      assert.equal(result.ok, false)
      assert.equal(typeof result.error.message, 'string')
      assert.deepEqual(result.error.details, {}, 'the error envelope requires details')
    }
  })

  it('rejects unknown endpoints', async () => {
    const mounted = await mount({ withConnection: true })
    const result = mounted.rpc.handler?.('delete-everything', {}, undefined, OWNER)
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'prompt-discipline/unknown-endpoint')
  })

  it('returns a fully populated success view (no undefined members)', async () => {
    // The browser client validates the whole response envelope with zod; one
    // `undefined` member in the value rejects it as "invalid client-request message".
    const mounted = await mount({ withConnection: true })
    const state = mounted.rpc.handler?.('state', {}, undefined, OWNER)
    assert.equal(state.ok, true)
    const value = state.value
    assert.deepEqual(value.warnings, [])
    assert.equal(value.savedAt, null)
    assert.equal(typeof value.configPath, 'string')
    assert.equal(value.settings.discipline.text, '')
    assert.deepEqual(value.settings.overrides, { read: true, grep: true, edit: true, lsp: true })
    assert.equal(value.settings.unreadNotice, true)
    // No assembly has run yet, so the application outcome stays at its initial shape.
    assert.deepEqual(value.application, { overrides: {}, discipline: 'unknown' })
    const saved = mounted.rpc.handler?.('save', { strict: true }, undefined, OWNER)
    assert.equal(saved.ok, true)
    assert.equal(typeof saved.value.savedAt, 'string')
  })
})

/** A read result exactly as the tool renders it: envelope, body, footer. */
function readEnvelope(footer: string, body = '1: alpha\n2: beta'): string {
  return `<path>C:\\work\\file.ts</path>\n<type>file</type>\n<content>\n${body}\n\n${footer}\n</content>`
}

describe('incomplete-read notice', () => {
  it('names how many lines were not returned', () => {
    const text = withIncompleteNotice(readEnvelope('(Showing lines 1-2 of 10. Use offset=3 to continue.)'))
    assert.ok(text !== undefined)
    assert.match(text, /\[This read is incomplete: 8 of 10 lines were not returned\.\]\n<\/content>$/u)
    assert.match(text, /\(Showing lines 1-2 of 10\./u, 'the original footer must survive')
    // The read card's presenter accepts only this envelope and only one content block.
    assert.match(text as string, /^<path>[^\n]*<\/path>\n<type>file<\/type>\n<content>\n[\s\S]*\n<\/content>$/u)
  })

  it('counts from the window itself, not from line one', () => {
    const text = withIncompleteNotice(readEnvelope('(Showing lines 100-199 of 300. Use offset=200 to continue.)', '100: a'))
    assert.ok(text !== undefined)
    assert.match(text, /200 of 300 lines were not returned/u)
  })

  it('marks a byte-capped window without inventing a count', () => {
    const text = withIncompleteNotice(readEnvelope('(Output capped. Showing lines 1-1987. Use offset=1988 to continue.)'))
    assert.ok(text !== undefined)
    assert.match(text, /output was capped before the end of the file/u)
  })

  it('leaves a complete read alone', () => {
    assert.equal(withIncompleteNotice(readEnvelope('(End of file - total 2 lines)')), undefined)
  })

  it('is idempotent', () => {
    const once = withIncompleteNotice(readEnvelope('(Showing lines 1-2 of 10. Use offset=3 to continue.)'))
    assert.equal(withIncompleteNotice(once as string), undefined)
  })

  it('ignores text that is not the read envelope', () => {
    assert.equal(withIncompleteNotice('(Showing lines 1-2 of 10. Use offset=3 to continue.)'), undefined)
    assert.equal(withIncompleteNotice('plain output'), undefined)
  })

  it('only rewrites an accepted read result with one text block', () => {
    const exec = { name: 'read' }
    const text = readEnvelope('(Showing lines 1-2 of 10. Use offset=3 to continue.)')
    const result = { isError: false, content: [{ type: 'text', text }] }
    const accept = { kind: 'accept' }
    const rewritten = annotateReadResult(exec, result, accept)
    assert.ok(Array.isArray((rewritten as any).content))

    assert.equal(annotateReadResult({ name: 'bash' }, result, accept), accept)
    assert.equal(annotateReadResult(exec, { ...result, isError: true }, accept), accept)
    assert.equal(annotateReadResult(exec, { ...result, content: [...result.content, ...result.content] }, accept), accept)
    const blocked = { kind: 'block', feedback: [] }
    assert.equal(annotateReadResult(exec, result, blocked), blocked)
    const valueDecision = { kind: 'accept', value: 1 }
    assert.equal(annotateReadResult(exec, result, valueDecision), valueDecision)
  })

  it('reaches the model through the real post-execute event', async () => {
    const mounted = await mount()
    const exec = { name: 'read' }
    const result = {
      isError: false,
      content: [{ type: 'text', text: readEnvelope('(Showing lines 1-2 of 10. Use offset=3 to continue.)') }],
    }
    const decision = await (mounted.ctx as any).waterfall(
      mounted.ctx, 'tools/post-execute', exec, result, () => Promise.resolve({ kind: 'accept' }),
    )
    assert.match(decision.content[0].text, /This read is incomplete: 8 of 10/u)
  })

  it('stays out of the result when the toggle is off', async () => {
    const mounted = await mount({ pluginConfig: { unreadNotice: false } })
    const result = {
      isError: false,
      content: [{ type: 'text', text: readEnvelope('(Showing lines 1-2 of 10. Use offset=3 to continue.)') }],
    }
    const decision = await (mounted.ctx as any).waterfall(
      mounted.ctx, 'tools/post-execute', { name: 'read' }, result, () => Promise.resolve({ kind: 'accept' }),
    )
    assert.equal(decision.content, undefined)
  })
})
