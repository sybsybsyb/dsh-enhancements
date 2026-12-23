#!/usr/bin/env node
/** WorkBuddy UserPromptSubmit hook: one visible-user-response reminder for every human prompt. */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { WORKBUDDY_RESPONSE_REMINDER_TEXT } from '../lib/messages.mjs'
import { freshProgressState, nextCheckAt, readProgressState, writeProgressState } from '../lib/state.mjs'

export function evaluateUserPromptSubmit(event, options = {}) {
  const now = options.now ?? Date.now()
  const random = options.random ?? Math.random
  if (!event || typeof event !== 'object') return undefined
  if (event.hook_event_name && event.hook_event_name !== 'UserPromptSubmit') return undefined
  if (event.is_internal_continuation === true || event.agent_id) return undefined
  if (typeof event.prompt !== 'string' || event.prompt.trim().length === 0) return undefined
  const dataDir = options.dataDir
  if (event.session_id !== undefined) {
    try {
      const state = readProgressState(dataDir, event.session_id) ?? freshProgressState(now, random)
      state.lastProgressAt = now
      state.errorStreak = 0
      state.lastNudgeAt = 0
      state.nextCheckAt = nextCheckAt(now, random)
      writeProgressState(dataDir, event.session_id, state)
    } catch { /* optional state; never block a prompt */ }
  }
  return {
    continue: true,
    suppressOutput: true,
    hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: WORKBUDDY_RESPONSE_REMINDER_TEXT },
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain) {
  let output = {}
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, '') || '{}')
    output = evaluateUserPromptSubmit(input, { dataDir: process.argv[2] }) ?? {}
  } catch { output = {} }
  try { process.stdout.write(JSON.stringify(output)) } catch { /* fail open */ }
  process.exitCode = 0
}
