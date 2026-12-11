/**
 * DeepSeek Harness plugin: correct the built-in read/grep/edit/lsp guidance and
 * add an exploration-discipline section.
 *
 * It works on the assembled system prompt (`system-prompt/assemble`) rather
 * than by re-registering the sections. Tool guidance is registered inside the
 * agent preset's scope; a section registered at the root scope would lose to
 * that nearer definition, while the assembly waterfall sees the winning
 * definition for every scope.
 *
 * Each replacement is gated on the exact built-in text: if upstream rewords its
 * guidance, the gate stops matching and this plugin leaves the new wording in
 * place instead of restoring an older opinion over it.
 *
 * The Web panel edits the persisted settings through the optional
 * `connection` RPC channel; a deployment without that service keeps using the
 * patch config, which is the plugin's only input there.
 * @module dsh-prompt-discipline
 */

import {
  defaultConfigPath, mergeConfig, readConfigFile, removeConfigFile, writeConfigFile,
} from './config-file.js'
import { annotateReadResult } from './read-notice.js'
import { BUILTIN, DISCIPLINE_ORDER, DISCIPLINE_SECTION, DISCIPLINE_TEXT, REPLACEMENT } from './texts.js'

export const name = 'prompt-discipline'

/** The assembly event is dispatched by the system-prompt service. */
export const inject = ['systemPrompt']

/** Browser panel channel; the client half calls this path through `connection.rpc`. */
export const RPC_CHANNEL = '/prompt-discipline'

/** Longest accepted discipline text; the panel edits a prose section, not a document. */
const MAX_DISCIPLINE_CHARS = 20_000

/** Short tool name as written in the plugin config, mapped to its prompt section. */
const CONFIG_KEYS = {
  read: 'tool:read',
  grep: 'tool:grep',
  edit: 'tool:edit',
  lsp: 'tool:lsp',
}

const CONFIG_FIELDS = new Set(['overrides', 'discipline', 'strict', 'configPath', 'unreadNotice'])

/**
 * Validate raw plugin configuration into the settings one assembly uses.
 * Misconfiguration throws at plugin load: a silently ignored key would leave a
 * deployment believing it overrode something it did not.
 * @param config - raw configuration from cordis.yml (absent for defaults).
 * @returns resolved overrides (section name to text), discipline settings, and the match gate.
 */
export function resolveSettings(config = {}) {
  const unknownFields = Object.keys(config).filter(field => !CONFIG_FIELDS.has(field))
  if (unknownFields.length > 0) {
    throw new Error(`prompt-discipline: unknown config field${unknownFields.length > 1 ? 's' : ''} ${unknownFields.map(field => JSON.stringify(field)).join(', ')}; expected ${[...CONFIG_FIELDS].join(', ')}`)
  }
  const strict = config.strict ?? true
  if (typeof strict !== 'boolean') {
    throw new Error(`prompt-discipline: \`strict\` must be a boolean, got ${JSON.stringify(strict)}`)
  }
  const unreadNotice = config.unreadNotice ?? true
  if (typeof unreadNotice !== 'boolean') {
    throw new Error(`prompt-discipline: \`unreadNotice\` must be a boolean, got ${JSON.stringify(unreadNotice)}`)
  }

  // Every shipped section starts out replaced; `overrides` patches that set per key.
  const overrides = new Map()
  for (const section of Object.values(CONFIG_KEYS)) overrides.set(section, REPLACEMENT[section])
  if (config.overrides !== undefined) {
    if (config.overrides === null || typeof config.overrides !== 'object' || Array.isArray(config.overrides)) {
      throw new Error('prompt-discipline: `overrides` must be an object keyed by read, grep, edit, and lsp')
    }
    for (const [key, value] of Object.entries(config.overrides)) {
      const section = CONFIG_KEYS[key]
      if (section === undefined) {
        throw new Error(`prompt-discipline: unknown override ${JSON.stringify(key)}; expected one of ${Object.keys(CONFIG_KEYS).join(', ')}`)
      }
      if (value === false) overrides.delete(section)
      else if (value === true) overrides.set(section, REPLACEMENT[section])
      else if (typeof value === 'string' && value.trim() !== '') overrides.set(section, value)
      else {
        throw new Error(`prompt-discipline: override ${JSON.stringify(key)} must be true, false, or nonempty text, got ${JSON.stringify(value)}`)
      }
    }
  }

  const disciplineConfig = config.discipline ?? true
  let enabled = true
  let text = DISCIPLINE_TEXT
  let order = DISCIPLINE_ORDER
  if (typeof disciplineConfig === 'boolean') {
    enabled = disciplineConfig
  } else if (disciplineConfig !== null && typeof disciplineConfig === 'object' && !Array.isArray(disciplineConfig)) {
    const unknownDiscipline = Object.keys(disciplineConfig).filter(field => !['enabled', 'text', 'order'].includes(field))
    if (unknownDiscipline.length > 0) {
      throw new Error(`prompt-discipline: unknown \`discipline\` field${unknownDiscipline.length > 1 ? 's' : ''} ${unknownDiscipline.map(field => JSON.stringify(field)).join(', ')}`)
    }
    if (disciplineConfig.enabled !== undefined && typeof disciplineConfig.enabled !== 'boolean') {
      throw new Error(`prompt-discipline: \`discipline.enabled\` must be a boolean, got ${JSON.stringify(disciplineConfig.enabled)}`)
    }
    enabled = disciplineConfig.enabled ?? true
    if (typeof disciplineConfig.text === 'string' && disciplineConfig.text.trim() !== '') text = disciplineConfig.text
    if (disciplineConfig.order !== undefined) order = disciplineConfig.order
  } else {
    throw new Error('prompt-discipline: `discipline` must be a boolean or an object with enabled, text, and order')
  }
  if (!Number.isFinite(order)) {
    throw new Error(`prompt-discipline: \`discipline.order\` must be a finite number, got ${JSON.stringify(order)}`)
  }

  return { strict, unreadNotice, overrides, discipline: { enabled, text, order } }
}

/**
 * Apply the settings to one assembled presentation.
 * @param presentation - the assembly returned by the downstream waterfall chain.
 * @param settings - resolved {@link resolveSettings} output.
 * @returns a presentation with the gated overrides applied and the discipline section in place.
 */
export function rewritePresentation(presentation, settings) {
  const sections = presentation.sections.map((section) => {
    const replacement = settings.overrides.get(section.name)
    if (replacement === undefined) return section
    const current = section.text.trim()
    if (current === replacement.trim()) return section
    if (settings.strict && current !== BUILTIN[section.name].trim()) return section
    return { ...section, text: replacement }
  })

  if (!settings.discipline.enabled) return { ...presentation, sections }
  const discipline = { name: DISCIPLINE_SECTION, order: settings.discipline.order, text: settings.discipline.text }
  const existing = sections.findIndex(section => section.name === DISCIPLINE_SECTION)
  if (existing === -1) sections.push(discipline)
  else sections[existing] = discipline
  return { ...presentation, sections }
}

/**
 * Record what the last assembly did with each configured section, so the Web
 * panel can tell an applied override from an absent tool or a reworded one.
 * @param sections - the rewritten assembly's sections.
 * @param settings - resolved settings the assembly used.
 * @returns per-section outcome and the discipline outcome.
 */
export function describeApplication(sections, settings) {
  const byName = new Map(sections.map(section => [section.name, section]))
  const overrides = {}
  for (const [name, text] of settings.overrides) {
    const section = byName.get(name)
    overrides[name] = section === undefined
      ? 'absent'
      : section.text.trim() === text.trim() ? 'applied' : 'unmatched'
  }
  const disciplineSection = byName.get(DISCIPLINE_SECTION)
  return {
    overrides,
    discipline: !settings.discipline.enabled
      ? 'off'
      : disciplineSection === undefined ? 'absent' : 'applied',
  }
}

/** Accepted values of one override in the Web panel payload: present boolean toggles only. */
function readOverridesPayload(value) {
  if (value === undefined) return undefined
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('`overrides` must be an object keyed by read, grep, edit, and lsp')
  }
  const overrides = {}
  for (const [key, enabled] of Object.entries(value)) {
    if (!Object.hasOwn(CONFIG_KEYS, key)) {
      throw new Error(`unknown override ${JSON.stringify(key)}; expected one of ${Object.keys(CONFIG_KEYS).join(', ')}`)
    }
    if (typeof enabled !== 'boolean') throw new Error(`override ${JSON.stringify(key)} must be a boolean`)
    overrides[key] = enabled
  }
  return overrides
}

/** Validate one panel save into the exact object written to disk. */
function buildStoredConfig(payload) {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('the save payload must be an object')
  }
  const unknown = Object.keys(payload).filter(key => !['strict', 'unreadNotice', 'overrides', 'discipline'].includes(key))
  if (unknown.length > 0) throw new Error(`unknown field${unknown.length > 1 ? 's' : ''} ${unknown.map(key => JSON.stringify(key)).join(', ')}`)

  const stored = {}
  if (payload.strict !== undefined) {
    if (typeof payload.strict !== 'boolean') throw new Error('`strict` must be a boolean')
    stored.strict = payload.strict
  }
  if (payload.unreadNotice !== undefined) {
    if (typeof payload.unreadNotice !== 'boolean') throw new Error('`unreadNotice` must be a boolean')
    stored.unreadNotice = payload.unreadNotice
  }
  const overrides = readOverridesPayload(payload.overrides)
  if (overrides !== undefined) stored.overrides = overrides

  if (payload.discipline !== undefined) {
    const discipline = payload.discipline
    if (discipline === null || typeof discipline !== 'object' || Array.isArray(discipline)) {
      throw new Error('`discipline` must be an object with enabled and text')
    }
    const unknownDiscipline = Object.keys(discipline).filter(key => !['enabled', 'text'].includes(key))
    if (unknownDiscipline.length > 0) throw new Error(`unknown discipline field ${JSON.stringify(unknownDiscipline[0])}`)
    const resolved = {}
    if (discipline.enabled !== undefined) {
      if (typeof discipline.enabled !== 'boolean') throw new Error('`discipline.enabled` must be a boolean')
      resolved.enabled = discipline.enabled
    }
    if (discipline.text !== undefined) {
      if (typeof discipline.text !== 'string') throw new Error('`discipline.text` must be a string')
      if (discipline.text.length > MAX_DISCIPLINE_CHARS) {
        throw new Error(`\`discipline.text\` exceeds ${MAX_DISCIPLINE_CHARS} characters`)
      }
      resolved.text = discipline.text
    }
    stored.discipline = resolved
  }
  return stored
}

/**
 * Install the assembly listener and, where a Web connection exists, its panel channel.
 * @param ctx - plugin context; registrations are disposed with it.
 * @param config - raw plugin configuration (see {@link resolveSettings}).
 */
export function apply(ctx, config) {
  const baseConfig = config ?? {}
  const configPath = typeof baseConfig.configPath === 'string' && baseConfig.configPath.trim() !== ''
    ? baseConfig.configPath
    : defaultConfigPath()

  const warnings = []
  /** Resolved settings the assembly listener reads; replaced in place by a panel save. */
  let settings
  /** ISO timestamp of the last panel save, shown in the panel footer. */
  let savedAt

  /** Re-read the stored settings, degrading to the patch config when the file is unusable. */
  function loadStored() {
    const read = readConfigFile(configPath)
    if (read.error !== undefined) {
      warnings.push(`${read.error.message}; using the patch config`)
      settings = resolveSettings(baseConfig)
      return
    }
    const fileConfig = read.config ?? {}
    if (Object.keys(fileConfig).length === 0) {
      settings = resolveSettings(baseConfig)
      return
    }
    try {
      settings = resolveSettings(mergeConfig(baseConfig, fileConfig))
    } catch (error) {
      warnings.push(`${configPath}: ${error?.message ?? error}; using the patch config`)
      settings = resolveSettings(baseConfig)
    }
  }

  loadStored()

  /** Outcome of the most recent assembly, for the panel; `unknown` until this process assembled once. */
  let application = { overrides: {}, discipline: 'unknown' }

  ctx.on('system-prompt/assemble', async (assembly, _context, next) => {
    const downstream = await next()
    const rewritten = rewritePresentation(downstream, settings)
    application = describeApplication(rewritten.sections, settings)
    return rewritten
  })

  // Result-level completion marker: the prompt teaches how to read the footer,
  // this puts the fact itself in front of the model. Never throws outward — a
  // tool result must reach the model even when this transform cannot run.
  ctx.on('tools/post-execute', async (exec, result, next) => {
    const downstream = await next()
    if (!settings.unreadNotice) return downstream
    try {
      return annotateReadResult(exec, result, downstream)
    } catch {
      return downstream
    }
  })

  /** Everything the panel renders: effective settings, what the last assembly did, and the file it came from. */
  function view() {
    const overrides = {}
    const customText = {}
    for (const [key, section] of Object.entries(CONFIG_KEYS)) {
      const text = settings.overrides.get(section)
      overrides[key] = text !== undefined
      if (text !== undefined && text !== REPLACEMENT[section]) customText[key] = text
    }
    return {
      settings: {
        strict: settings.strict,
        unreadNotice: settings.unreadNotice,
        overrides,
        customText,
        discipline: {
          enabled: settings.discipline.enabled,
          text: settings.discipline.text === DISCIPLINE_TEXT ? '' : settings.discipline.text,
        },
      },
      application,
      defaults: {
        strict: true,
        unreadNotice: true,
        overrides: { read: true, grep: true, edit: true, lsp: true },
        disciplineText: DISCIPLINE_TEXT,
      },
      configPath,
      savedAt,
      // The browser client validates every response value through zod; an
      // `undefined` member would fail the whole envelope, so list empties are
      // always arrays and savedAt is null rather than undefined.
      warnings: warnings.length > 0 ? [...warnings] : [],
      savedAt: savedAt ?? null,
    }
  }

  /**
   * One panel call: validate, persist, then swap the live settings in place.
   * The envelope's `details` field is required by the RPC error schema, so
   * every failure carries one; the browser client throws on any error that
   * does not.
   */
  function handle(endpoint, payload, _signal, peer) {
    if (peer?.principal?.kind !== 'owner') {
      return { ok: false, error: { code: 'prompt-discipline/forbidden', message: 'only the profile owner may change these settings', details: {} } }
    }
    try {
      if (endpoint === 'state') return { ok: true, value: view() }
      if (endpoint === 'save') {
        const next = buildStoredConfig(payload)
        const merged = mergeConfig(baseConfig, next)
        try {
          // Fail before writing: an invalid save must not touch the file.
          const validated = resolveSettings(merged)
          writeConfigFile(configPath, next)
          settings = validated
          savedAt = new Date().toISOString()
          warnings.length = 0
          return { ok: true, value: view() }
        } catch (error) {
          return {
            ok: false,
            error: { code: 'prompt-discipline/invalid-settings', message: String(error?.message ?? error), details: {} },
          }
        }
      }
      if (endpoint === 'reset') {
        removeConfigFile(configPath)
        settings = resolveSettings(baseConfig)
        savedAt = undefined
        warnings.length = 0
        return { ok: true, value: view() }
      }
      return { ok: false, error: { code: 'prompt-discipline/unknown-endpoint', message: `unknown endpoint ${JSON.stringify(endpoint)}`, details: {} } }
    } catch (error) {
      return { ok: false, error: { code: 'prompt-discipline/save-failed', message: String(error?.message ?? error), details: {} } }
    }
  }

  try {
    // `webServer` is not used directly: `connection.rpc` resolves the channel
    // route against the reading context, so a caller that has not injected the
    // server registers nothing and throws "RPC channels require a WebServer".
    ctx.inject(['connection', 'webServer'], (inner) => {
      const rpc = inner.connection?.rpc
      if (typeof rpc?.handle !== 'function') {
        warnings.push('connection.rpc.handle is unavailable; the panel cannot read or save settings')
        return
      }
      try {
        inner.effect(() => rpc.handle(RPC_CHANNEL, handle), 'prompt-discipline: settings rpc')
      } catch (error) {
        warnings.push(`rpc channel registration failed: ${error?.message ?? error}`)
      }
    })
  } catch (error) {
    // No connection service in this deployment (CLI, SDK): the patch config is the whole input.
    if (!String(error?.message ?? error).includes('connection')) throw error
  }
}

export default { name, inject, apply }
