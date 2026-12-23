#!/usr/bin/env node
/**
 * Install-time model capability setup for DSH Enhancements.
 *
 * Adds `input: [text, image]` and the selectable `reasoningEfforts` map to the
 * configured model entry inside the active DSH profile's `llm-pi-ai` patch.
 * It edits only that model entry, preserves the rest of the user's YAML file,
 * backs it up before changing it, and is idempotent. It does not create API
 * credentials, baseURLs, or a new provider route.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const DEFAULTS = Object.freeze({
  provider: 'ali',
  model: 'deepseek-v4.1-flash-1214',
  input: Object.freeze(['text', 'image']),
  reasoningEfforts: Object.freeze({
    minimal: 'minimal',
    low: 'low',
    medium: 'medium',
    high: 'high',
    xhigh: 'xhigh',
    max: 'max',
  }),
})

const indentOf = line => /^(\s*)/.exec(line)[1].length
const isBlank = line => line.trim().length === 0
const unquote = value => {
  const trimmed = value.trim()
  return (trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ? trimmed.slice(1, -1)
    : trimmed
}

function topLevelRanges(lines) {
  const starts = []
  for (let index = 0; index < lines.length; index += 1) {
    if (/^-\s+/.test(lines[index])) starts.push(index)
  }
  return starts.map((start, position) => ({ start, end: position + 1 < starts.length ? starts[position + 1] : lines.length }))
}

function scalarAt(lines, start, end, key, wantedIndent) {
  const pattern = new RegExp(`^(\\s*)${key}:\\s*(.*?)\\s*(?:#.*)?$`)
  for (let index = start; index < end; index += 1) {
    if (isBlank(lines[index]) || /^\s*#/.test(lines[index])) continue
    const match = pattern.exec(lines[index])
    if (!match) continue
    if (wantedIndent !== undefined && match[1].length !== wantedIndent) continue
    return { index, indent: match[1].length, value: unquote(match[2]) }
  }
  return undefined
}

function findModels(lines, providersIndex, providersEnd, provider) {
  const first = lines.findIndex((line, index) => index > providersIndex && index < providersEnd && !isBlank(line) && !/^\s*#/.test(line) && indentOf(line) > indentOf(lines[providersIndex]))
  if (first < 0) return undefined
  const providerIndent = indentOf(lines[first])
  let providerIndex = -1
  let providerEnd = providersEnd
  for (let index = first; index < providersEnd; index += 1) {
    if (isBlank(lines[index]) || /^\s*#/.test(lines[index])) continue
    const indent = indentOf(lines[index])
    if (indent <= indentOf(lines[providersIndex])) { providerEnd = index; break }
    if (indent === providerIndent) {
      const match = /^\s*([^:#]+):\s*(?:#.*)?$/.exec(lines[index])
      if (match && unquote(match[1]) === provider) { providerIndex = index; break }
    }
  }
  if (providerIndex < 0) return { providerFound: false }
  const child = lines.findIndex((line, index) => index > providerIndex && index < providersEnd && !isBlank(line) && !/^\s*#/.test(line) && indentOf(line) > providerIndent)
  if (child < 0) return { providerFound: true, providerIndex, providerEnd, providerIndent, modelsIndex: -1 }
  const modelsIndent = indentOf(lines[child])
  for (let index = child; index < providersEnd; index += 1) {
    if (isBlank(lines[index]) || /^\s*#/.test(lines[index])) continue
    const indent = indentOf(lines[index])
    if (indent <= providerIndent) { providerEnd = index; break }
    if (indent === modelsIndent && /^\s*models:\s*(?:#.*)?$/.test(lines[index])) {
      return { providerFound: true, providerIndex, providerEnd, providerIndent, modelsIndex: index, modelsIndent }
    }
  }
  return { providerFound: true, providerIndex, providerEnd, providerIndent, modelsIndex: -1 }
}

/** Patch YAML text in memory; exported for deterministic tests. */
export function configureModelCapabilities(text, options = {}) {
  const provider = options.provider ?? DEFAULTS.provider
  const model = options.model ?? DEFAULTS.model
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const hadTrailingNewline = text.endsWith('\n')
  const lines = text.split(/\r?\n/)
  if (hadTrailingNewline) lines.pop()

  const range = topLevelRanges(lines).find(item => {
    const inlineId = /^-\s+id:\s*(.+?)\s*(?:#.*)?$/.exec(lines[item.start])
    return inlineId !== null && unquote(inlineId[1]) === 'llm-pi-ai'
  })
  if (range === undefined) return { changed: false, text, note: 'profile patch has no llm-pi-ai entry; model setup skipped' }
  const providers = scalarAt(lines, range.start, range.end, 'providers', undefined)
  if (providers === undefined) return { changed: false, text, note: 'llm-pi-ai entry has no providers block; model setup skipped' }
  const providersEnd = (() => {
    for (let index = range.end - 1; index > providers.index; index -= 1) {
      if (!isBlank(lines[index]) && !/^\s*#/.test(lines[index])) return index + 1
    }
    return providers.index + 1
  })()
  const found = findModels(lines, providers.index, providersEnd, provider)
  if (!found?.providerFound) return { changed: false, text, note: `provider "${provider}" is not present under llm-pi-ai; model setup skipped` }

  if (found.modelsIndex < 0) {
    const modelsIndent = found.providerIndent + 2
    const entryIndent = modelsIndent + 2
    const fieldIndent = entryIndent + 2
    const pad = count => ' '.repeat(count)
    const block = [
      `${pad(modelsIndent)}models:`,
      `${pad(entryIndent)}- id: ${model}`,
      `${pad(fieldIndent)}name: ${model}`,
      `${pad(fieldIndent)}input:`,
      ...DEFAULTS.input.map(item => `${pad(fieldIndent + 2)}- ${item}`),
      `${pad(fieldIndent)}reasoningEfforts:`,
      ...Object.entries(DEFAULTS.reasoningEfforts).map(([level, wire]) => `${pad(fieldIndent + 2)}${level}: ${wire}`),
    ]
    lines.splice(found.providerIndex + 1, 0, ...block)
    return { changed: true, text: lines.join(eol) + (hadTrailingNewline ? eol : ''), note: `added models list with ${model}; set baseURL/apiKeyEnv/credentials separately if not already configured` }
  }

  const modelsIndent = found.modelsIndent
  const entryIndent = (() => {
    for (let index = found.modelsIndex + 1; index < found.providerEnd; index += 1) {
      if (isBlank(lines[index]) || /^\s*#/.test(lines[index])) continue
      if (indentOf(lines[index]) <= modelsIndent) break
      if (/^\s*-\s+/.test(lines[index])) return indentOf(lines[index])
    }
    return modelsIndent + 2
  })()
  let entryStart = -1
  let entryEnd = -1
  // Locate the requested "- id: <model>" list item and its full field range.
  for (let index = found.modelsIndex + 1; index < found.providerEnd; index += 1) {
    const line = lines[index]
    if (isBlank(line) || /^\s*#/.test(line)) continue
    const indent = indentOf(line)
    if (indent <= modelsIndent) break
    if (indent === entryIndent && /^\s*-\s+/.test(line)) {
      if (entryStart >= 0) { entryEnd = index; break }
      const inline = /^\s*-\s+id:\s*(.+?)\s*(?:#.*)?$/.exec(line)
      if (inline && unquote(inline[1]) === model) entryStart = index
    }
  }
  if (entryStart >= 0 && entryEnd < 0) {
    entryEnd = found.providerEnd
    for (let index = entryStart + 1; index < found.providerEnd; index += 1) {
      if (isBlank(lines[index])) continue
      if (indentOf(lines[index]) <= modelsIndent) { entryEnd = index; break }
    }
  }

  if (entryStart < 0) {
    const newEntry = [
      `${' '.repeat(entryIndent)}- id: ${model}`,
      `${' '.repeat(entryIndent + 2)}name: ${model}`,
      `${' '.repeat(entryIndent + 2)}input:`,
      ...DEFAULTS.input.map(item => `${' '.repeat(entryIndent + 4)}- ${item}`),
      `${' '.repeat(entryIndent + 2)}reasoningEfforts:`,
      ...Object.entries(DEFAULTS.reasoningEfforts).map(([level, wire]) => `${' '.repeat(entryIndent + 4)}${level}: ${wire}`),
    ]
    let insertAt = found.modelsIndex + 1
    for (let index = found.modelsIndex + 1; index < found.providerEnd; index += 1) {
      const line = lines[index]
      if (isBlank(line)) continue
      if (indentOf(line) <= modelsIndent) break
      insertAt = index + 1
    }
    lines.splice(insertAt, 0, ...newEntry)
    return { changed: true, text: lines.join(eol) + (hadTrailingNewline ? eol : ''), note: `appended model ${model} under ${provider}` }
  }

  let fieldIndent = entryIndent + 2
  for (let index = entryStart + 1; index < entryEnd; index += 1) {
    if (isBlank(lines[index]) || /^\s*#/.test(lines[index])) continue
    const indent = indentOf(lines[index])
    if (indent <= entryIndent) break
    fieldIndent = indent
    break
  }
  const entrySlice = lines.slice(entryStart, entryEnd)
  const hasKey = key => entrySlice.some(line => new RegExp(`^\\s{${fieldIndent}}${key}:`).test(line))
  const missing = []
  if (!hasKey('input')) missing.push('input')
  if (!hasKey('reasoningEfforts')) missing.push('reasoningEfforts')
  if (missing.length === 0) return { changed: false, text, note: `${provider}/${model} already declares input and reasoningEfforts` }

  let insertAt = entryEnd
  while (insertAt > entryStart + 1 && isBlank(lines[insertAt - 1])) insertAt -= 1
  const pad = ' '.repeat(fieldIndent)
  const additions = []
  for (const key of missing) {
    if (key === 'input') {
      additions.push(`${pad}input:`, ...DEFAULTS.input.map(item => `${pad}  - ${item}`))
    } else {
      additions.push(`${pad}reasoningEfforts:`, ...Object.entries(DEFAULTS.reasoningEfforts).map(([level, wire]) => `${pad}  ${level}: ${wire}`))
    }
  }
  lines.splice(insertAt, 0, ...additions)
  return { changed: true, text: lines.join(eol) + (hadTrailingNewline ? eol : ''), note: `${provider}/${model}: added ${missing.join(' and ')}` }
}

export function isDshProfileDir(dir) {
  try {
    if (!fs.existsSync(path.join(dir, 'cordis.patch.yml'))) return false
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    return manifest?.dsh?.profile !== undefined
  } catch { return false }
}

/** Locate the active profile without guessing unrelated user profiles. */
export function findProfileDir(env = process.env, cwd = process.cwd()) {
  if (env.DSH_ENHANCEMENTS_PROFILE_DIR && isDshProfileDir(env.DSH_ENHANCEMENTS_PROFILE_DIR)) return env.DSH_ENHANCEMENTS_PROFILE_DIR
  if (env.DSH_PROFILE_DIR && isDshProfileDir(env.DSH_PROFILE_DIR)) return env.DSH_PROFILE_DIR
  for (const candidate of [env.INIT_CWD, env.npm_config_local_prefix]) {
    if (candidate && isDshProfileDir(candidate)) return candidate
  }
  let cursor = path.resolve(cwd)
  for (let depth = 0; depth < 8; depth += 1) {
    if (isDshProfileDir(cursor)) return cursor
    const parent = path.dirname(cursor)
    if (parent === cursor) break
    cursor = parent
  }
  const dshHome = env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const profileName = env.DSH_PROFILE || 'desktop'
  const profileDir = path.join(dshHome, 'profiles', profileName)
  return isDshProfileDir(profileDir) ? profileDir : undefined
}

function parseArgs(argv) {
  const result = { dryRun: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--dry-run') result.dryRun = true
    else if (arg === '--help' || arg === '-h') result.help = true
    else if (['--profile-dir', '--patch', '--provider', '--model'].includes(arg)) {
      const value = argv[index + 1]
      if (!value) throw new Error(`${arg} requires a value`)
      if (arg === '--profile-dir') result.profileDir = value
      if (arg === '--patch') result.patch = value
      if (arg === '--provider') result.provider = value
      if (arg === '--model') result.model = value
      index += 1
    } else throw new Error(`unknown argument: ${arg}`)
  }
  return result
}

function helpText() {
  return [
    'Usage: node scripts/install-config.mjs [options]',
    '',
    'Adds image input and selectable reasoning efforts to the existing DSH model entry.',
    'Defaults: provider=ali model=deepseek-v4.1-flash-1214 profile=auto-detected DSH profile',
    '',
    'Options:',
    '  --profile-dir <dir>   DSH profile directory containing cordis.patch.yml',
    '  --patch <file>        Override the full path to cordis.patch.yml',
    '  --provider <key>      Provider key under llm-pi-ai.config.providers (default: ali)',
    '  --model <id>          Model id to configure (default: deepseek-v4.1-flash-1214)',
    '  --dry-run             Report what would change without writing',
    '  --help                Show this help',
  ].join('\n')
}

async function main() {
  let args
  try { args = parseArgs(process.argv.slice(2)) } catch (error) { console.error(`dsh-enhancements installer: ${error.message}`); process.exitCode = 1; return }
  if (args.help) { console.log(helpText()); return }
  const profileDir = args.profileDir ?? findProfileDir()
  const patchPath = args.patch ?? (profileDir === undefined ? undefined : path.join(profileDir, 'cordis.patch.yml'))
  if (patchPath === undefined || !fs.existsSync(patchPath)) {
    console.warn('dsh-enhancements installer: active DSH profile not found; model capabilities were not changed. Run `npm run setup:model -- --profile-dir <profile>` manually, or pass --profile-dir.')
    if (!process.env.npm_lifecycle_event && process.argv[2] !== undefined) process.exitCode = 1
    return
  }
  const original = fs.readFileSync(patchPath, 'utf8')
  const result = configureModelCapabilities(original, { provider: args.provider ?? DEFAULTS.provider, model: args.model ?? DEFAULTS.model })
  if (!result.changed) { console.log(`dsh-enhancements installer: ${result.note} (${patchPath})`); return }
  console.log(`dsh-enhancements installer: ${result.note}`)
  if (args.dryRun) { console.log('dry run: no files were written'); return }
  const backup = `${patchPath}.bak-dsh-enhancements-${Date.now()}`
  fs.copyFileSync(patchPath, backup)
  const temp = `${patchPath}.tmp-dsh-enhancements-${process.pid}`
  fs.writeFileSync(temp, result.text, 'utf8')
  fs.renameSync(temp, patchPath)
  console.log(`updated ${patchPath}`)
  console.log(`backup  ${backup}`)
  console.log('DSH hot reload should apply the new model capabilities; restart DSH if they do not appear.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main().catch(error => { console.error(`dsh-enhancements installer: ${error.stack || error}`); process.exitCode = 1 })
}
