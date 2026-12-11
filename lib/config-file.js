/**
 * Persisted settings for the prompt-discipline plugin, written by its Web panel.
 *
 * The file is the source of truth once it exists: `cordis.patch.yml` seeds the
 * defaults, the panel keeps the live copy, and the plugin merges the file over
 * the patch config per key so a hand edit of either side still works.
 */

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** Default location: the harness home's own subdirectory. */
export function defaultConfigPath() {
  const home = process.env.DSH_HOME?.trim()
  return join(home !== undefined && home !== '' ? home : join(homedir(), '.dsh'), 'prompt-discipline', 'config.json')
}

/**
 * Read the stored settings.
 * @param path - absolute config file path.
 * @returns the parsed object, or an error when the file exists but cannot be used.
 */
export function readConfigFile(path) {
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return {}
    return { error }
  }
  try {
    const parsed = JSON.parse(text)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { error: new Error(`${path} does not hold a JSON object`) }
    }
    return { config: parsed }
  } catch (error) {
    return { error: new Error(`${path} is not valid JSON: ${error?.message ?? error}`) }
  }
}

/**
 * Write the settings through a temporary file and a rename, so a crash never
 * leaves a half-written config behind.
 * @param path - absolute config file path.
 * @param config - complete settings object to persist.
 */
export function writeConfigFile(path, config) {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.tmp`
  writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  renameSync(temporary, path)
}

/**
 * Remove the stored settings; an absent file is the reset state, not a failure.
 * @param path - absolute config file path.
 */
export function removeConfigFile(path) {
  try {
    rmSync(path)
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Merge a stored config over a patch config.
 * @param base - config from cordis.patch.yml.
 * @param stored - config written by the Web panel.
 * @returns the merged config; a stored scalar or `false` wins over its base value.
 */
export function mergeConfig(base = {}, stored = {}) {
  const merged = { ...base, ...stored }
  const overrides = [base.overrides, stored.overrides].every(isPlainObject)
    ? { ...base.overrides, ...stored.overrides }
    : (stored.overrides ?? base.overrides)
  if (overrides !== undefined) merged.overrides = overrides
  const discipline = [base.discipline, stored.discipline].every(isPlainObject)
    ? { ...base.discipline, ...stored.discipline }
    : (stored.discipline ?? base.discipline)
  if (discipline !== undefined) merged.discipline = discipline
  return merged
}
