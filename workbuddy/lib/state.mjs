/**
 * Small, collision-safe per-session state for WorkBuddy's progress fallback.
 * WorkBuddy hooks are separate short-lived processes, so state lives in the
 * host-provided plugin data directory (not in the plugin installation cache).
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const CADENCE_MIN_MS = 4.5 * 60_000
export const CADENCE_MAX_MS = 5.5 * 60_000
export const ERROR_STREAK_LIMIT = 5
export const ERROR_NUDGE_GAP_MS = 3 * 60_000

export function nextCheckAt(now = Date.now(), random = Math.random) {
  return now + CADENCE_MIN_MS + random() * (CADENCE_MAX_MS - CADENCE_MIN_MS)
}

export function freshProgressState(now = Date.now(), random = Math.random) {
  return {
    version: 1,
    transcriptOffset: 0,
    visibleAssistantMessages: 0,
    lastProgressAt: now,
    nextCheckAt: nextCheckAt(now, random),
    lastNudgeAt: 0,
    errorStreak: 0,
    updatedAt: now,
  }
}

/** Prefer the explicit plugin data root substituted into the hook command. */
export function resolveDataRoot(explicit) {
  const candidates = [explicit, process.env.CODEBUDDY_PLUGIN_DATA, process.env.CLAUDE_PLUGIN_DATA]
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue
    const trimmed = candidate.trim()
    if (trimmed && !trimmed.includes('${') && !/[\r\n\0]/.test(trimmed)) return trimmed
  }
  return path.join(os.tmpdir(), 'dsh-enhancements-workbuddy-data')
}

export function stateFile(dataRoot, sessionId) {
  const raw = String(sessionId ?? 'default')
  const safe = /^[a-zA-Z0-9._:-]{1,128}$/.test(raw) ? raw.replaceAll(':', '_') : createHash('sha256').update(raw).digest('hex').slice(0, 32)
  return path.join(resolveDataRoot(dataRoot), 'state', `${safe}.json`)
}

export function readProgressState(dataRoot, sessionId) {
  try {
    const parsed = JSON.parse(fs.readFileSync(stateFile(dataRoot, sessionId), 'utf8'))
    if (parsed?.version !== 1 || !Number.isFinite(parsed.nextCheckAt) || !Number.isFinite(parsed.lastProgressAt)) return undefined
    return parsed
  } catch {
    return undefined
  }
}

export function writeProgressState(dataRoot, sessionId, state) {
  try {
    const file = stateFile(dataRoot, sessionId)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    state.updatedAt = Date.now()
    const temporary = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
    fs.writeFileSync(temporary, JSON.stringify(state), { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(temporary, file)
  } catch {
    // Progress fallback is best-effort; it must never block a user's turn.
  }
}

/** Extract visible ordinary assistant text, ignoring reasoning and tool calls. */
export function assistantVisibleText(record) {
  if (record === null || typeof record !== 'object') return ''
  const role = record.role ?? record.message?.role
  const type = record.type
  if (!((type === 'message' || type === 'assistant') && String(role).toLowerCase() === 'assistant')) return ''
  const content = record.content ?? record.message?.content
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue
    const blockType = String(block.type ?? '').toLowerCase()
    if (!['text', 'output_text', 'output-text'].includes(blockType)) continue
    if (typeof block.text === 'string' && block.text.trim()) parts.push(block.text)
  }
  return parts.join('\n').trim()
}

/**
 * Read only newly appended transcript bytes. Returns complete JSONL records and
 * the next byte offset; a partial final line is left for the following hook.
 */
export function readTranscriptDelta(file, offset) {
  if (typeof file !== 'string' || !file.trim()) return { records: [], offset: Number.isFinite(offset) ? offset : 0, truncated: false }
  let stat
  try { stat = fs.statSync(file) } catch { return { records: [], offset: Number.isFinite(offset) ? offset : 0, truncated: false } }
  let start = Number.isFinite(offset) && offset >= 0 ? offset : 0
  let truncated = false
  if (stat.size < start) {
    start = 0
    truncated = true
  }
  if (stat.size === start) return { records: [], offset: start, truncated }
  const length = stat.size - start
  const buffer = Buffer.alloc(length)
  const fd = fs.openSync(file, 'r')
  try {
    let read = 0
    while (read < length) {
      const count = fs.readSync(fd, buffer, read, length - read, start + read)
      if (count <= 0) break
      read += count
    }
    const text = buffer.subarray(0, read).toString('utf8')
    const lastNewline = text.lastIndexOf('\n')
    if (lastNewline < 0) return { records: [], offset: start, truncated }
    const complete = text.slice(0, lastNewline + 1)
    const records = []
    for (const line of complete.split('\n')) {
      if (!line.trim()) continue
      try { records.push(JSON.parse(line)) } catch { /* tolerate a malformed transcript line */ }
    }
    return { records, offset: start + Buffer.byteLength(complete, 'utf8'), truncated }
  } finally {
    fs.closeSync(fd)
  }
}

/** Incrementally count newly appended visible assistant messages. */
export function consumeVisibleAssistant(state, transcriptPath) {
  const delta = readTranscriptDelta(transcriptPath, state.transcriptOffset)
  state.transcriptOffset = delta.offset
  let added = 0
  for (const record of delta.records) {
    if (assistantVisibleText(record).length > 0) added += 1
  }
  state.visibleAssistantMessages += added
  return added
}
