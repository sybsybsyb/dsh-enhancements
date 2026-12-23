#!/usr/bin/env node
/**
 * WorkBuddy PostToolUse hook: deterministic time/error-based progress fallback.
 * It reads only new transcript bytes to know whether visible assistant text was
 * emitted, then may append one short reminder to the tool result for the model.
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  CADENCE_MAX_MS,
  CADENCE_MIN_MS,
  ERROR_NUDGE_GAP_MS,
  ERROR_STREAK_LIMIT,
  consumeVisibleAssistant,
  freshProgressState,
  nextCheckAt,
  readProgressState,
  stateFile,
  writeProgressState,
} from '../lib/state.mjs'
import { WORKBUDDY_PERIODIC_REMINDER_TEXT, workBuddyErrorReminderText } from '../lib/messages.mjs'

function toolFailed(response) {
  return response !== null && typeof response === 'object'
    && (response.isError === true || response.is_error === true)
}

function acquireLock(dataDir, sessionId) {
  const lock = `${stateFile(dataDir, sessionId)}.lock`
  try {
    fs.mkdirSync(path.dirname(lock), { recursive: true })
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        fs.mkdirSync(lock)
        return () => { try { fs.rmSync(lock, { recursive: true, force: true }) } catch { /* best effort */ } }
      } catch (error) {
        if (error?.code !== 'EEXIST') return undefined
        try {
          if (Date.now() - fs.statSync(lock).mtimeMs > 30_000) { fs.rmSync(lock, { recursive: true, force: true }); continue }
        } catch { /* lock vanished; retry */ }
        return undefined
      }
    }
  } catch { /* state is optional */ }
  return undefined
}

/**
 * Returns the hook output object for this tool result, or undefined when no
 * reminder is due. State updates are best-effort; failures fail open.
 */
export function evaluatePostToolUse(event, options = {}) {
  if (!event || typeof event !== 'object') return undefined
  if (event.hook_event_name && event.hook_event_name !== 'PostToolUse') return undefined
  if (event.agent_id || event.is_subagent === true) return undefined
  if (event.session_id === undefined || event.session_id === null) return undefined
  const now = options.now ?? Date.now()
  const random = options.random ?? Math.random
  const dataDir = options.dataDir
  const release = options.skipLock ? () => {} : acquireLock(dataDir, event.session_id)
  if (release === undefined) return undefined
  try {
    const existing = readProgressState(dataDir, event.session_id)
    const isNew = existing === undefined
    const state = existing ?? freshProgressState(now, random)
    let added = 0
    try { added = consumeVisibleAssistant(state, event.transcript_path) } catch { /* fallback uses timer without transcript */ }
    if (added > 0 && !isNew) {
      state.lastProgressAt = now
      state.errorStreak = 0
      state.nextCheckAt = nextCheckAt(now, random)
    }
    if (toolFailed(event.tool_response)) state.errorStreak = (state.errorStreak ?? 0) + 1
    else state.errorStreak = 0

    const stuck = state.errorStreak >= ERROR_STREAK_LIMIT && now - (state.lastNudgeAt ?? 0) >= ERROR_NUDGE_GAP_MS
    const periodic = now >= state.nextCheckAt && now - state.lastProgressAt >= CADENCE_MIN_MS - 1_000
    if (!stuck && !periodic) {
      writeProgressState(dataDir, event.session_id, state)
      return undefined
    }
    const additionalContext = stuck
      ? workBuddyErrorReminderText(state.errorStreak)
      : WORKBUDDY_PERIODIC_REMINDER_TEXT
    state.lastNudgeAt = now
    state.nextCheckAt = nextCheckAt(now, random)
    writeProgressState(dataDir, event.session_id, state)
    return {
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext,
      },
    }
  } catch {
    return undefined
  } finally {
    release()
  }
}

export const WORKBUDDY_PROGRESS_CONSTANTS = Object.freeze({
  CADENCE_MIN_MS,
  CADENCE_MAX_MS,
  ERROR_STREAK_LIMIT,
  ERROR_NUDGE_GAP_MS,
})

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain) {
  let output = {}
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, '') || '{}')
    output = evaluatePostToolUse(input, { dataDir: process.argv[2] }) ?? {}
  } catch { output = {} }
  try { process.stdout.write(JSON.stringify(output)) } catch { /* fail open */ }
  process.exitCode = 0
}
