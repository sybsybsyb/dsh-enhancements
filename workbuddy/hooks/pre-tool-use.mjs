#!/usr/bin/env node
/** WorkBuddy PreToolUse hook: deny high-risk foreground shell calls before dispatch. */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { foregroundShellRisk, isWorkBuddyShellTool } from '../lib/policy.mjs'
import { workBuddyForegroundDenyReason } from '../lib/messages.mjs'

export function evaluatePreToolUse(event) {
  if (!event || typeof event !== 'object') return {}
  if (event.hook_event_name && event.hook_event_name !== 'PreToolUse') return {}
  const toolName = event.tool_name ?? event.toolName ?? event.tool ?? event.name
  if (!isWorkBuddyShellTool(toolName)) return {}
  const args = event.tool_input ?? event.toolInput ?? event.input
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return {}
  const risk = foregroundShellRisk(args, {
    timeoutKeys: ['timeoutMs', 'timeout_ms', 'timeout'],
    backgroundKeys: ['run_in_background', 'runInBackground'],
  })
  if (risk === undefined) return {}
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: workBuddyForegroundDenyReason(toolName, risk),
    },
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain) {
  let output = {}
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, '') || '{}')
    output = evaluatePreToolUse(input)
  } catch { output = {} }
  try { process.stdout.write(JSON.stringify(output)) } catch { /* fail open */ }
  process.exitCode = 0
}
