// WorkBuddy-native adapter checks. These exercise hook handlers and CLI framing with synthetic payloads;
// WorkBuddy itself is not installed on the build machine, so host activation is verified by contract tests only.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { foregroundShellRisk, isWorkBuddyShellTool } from '../workbuddy/lib/policy.mjs'
import { WORKBUDDY_RESPONSE_REMINDER_TEXT, WORKBUDDY_PERIODIC_REMINDER_TEXT } from '../workbuddy/lib/messages.mjs'
import { CADENCE_MAX_MS, CADENCE_MIN_MS, freshProgressState, nextCheckAt, readProgressState } from '../workbuddy/lib/state.mjs'
import { evaluateUserPromptSubmit } from '../workbuddy/hooks/user-prompt-submit.mjs'
import { evaluatePreToolUse } from '../workbuddy/hooks/pre-tool-use.mjs'
import { evaluatePostToolUse } from '../workbuddy/hooks/post-tool-use.mjs'

const assert = (condition, message) => { if (!condition) throw new Error(message) }
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const json = relative => JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'))
const exists = relative => fs.existsSync(path.join(root, relative))

// Marketplace and native plugin manifest -------------------------------------------------------------
const market = json('.codebuddy-plugin/marketplace.json')
const entry = market.plugins.find(plugin => plugin.name === 'dsh-enhancements-workbuddy')
assert(market.name === 'dsh-enhancements' && entry && entry.source === './workbuddy', 'WorkBuddy marketplace exposes the native plugin')
const plugin = json('workbuddy/.codebuddy-plugin/plugin.json')
assert(plugin.name === entry.name && plugin.version === entry.version && plugin.version === json('package.json').version, 'marketplace, plugin and npm versions agree')
assert(plugin.rules === 'rules' && plugin.hooks === 'hooks/hooks.json', 'plugin declares native rules and hooks directories')
assert(exists('workbuddy/rules/progress-and-safety.md'), 'persistent rules file exists')
const hooks = json('workbuddy/hooks/hooks.json').hooks
for (const event of ['UserPromptSubmit', 'PreToolUse', 'PostToolUse']) assert(Array.isArray(hooks[event]) && hooks[event].length > 0, `${event} hook declared`)
assert(hooks.UserPromptSubmit[0].hooks[0].type === 'command' && hooks.UserPromptSubmit[0].hooks[0].command.includes('${CODEBUDDY_PLUGIN_ROOT}/hooks/user-prompt-submit.mjs'), 'UserPromptSubmit uses the installed plugin root placeholder')
assert(hooks.PreToolUse[0].matcher.includes('Bash') && hooks.PreToolUse[0].matcher.includes('PowerShell'), 'PreToolUse matcher covers WorkBuddy shell names')
for (const group of Object.values(hooks)) for (const entries of group) for (const hook of entries.hooks) {
  assert(!/[A-Za-z]:[\\/]/.test(hook.command) && !hook.command.includes('../'), 'hook command contains no machine-specific or escaping path: ' + hook.command)
  const script = /\$\{CODEBUDDY_PLUGIN_ROOT\}\/([^"\s]+)/.exec(hook.command)?.[1]
  assert(script && exists(path.join('workbuddy', script)), 'hook script exists: ' + script)
  assert(Number.isInteger(hook.timeout) && hook.timeout > 0 && hook.timeout <= 20, 'hook has a short positive timeout')
}
const rules = fs.readFileSync(path.join(root, 'workbuddy/rules/progress-and-safety.md'), 'utf8')
assert(rules.includes('Respond to every human-authored user message first') && rules.includes('Major-stage opening') && rules.includes('Periodic status update') && rules.includes('five minutes'), 'rules carry the communication contract')
assert(rules.includes('run_in_background: true') && rules.includes('Background execution is always allowed') && rules.includes('WorkBuddy’s own permissions, approvals, and sandbox still apply'), 'rules carry WorkBuddy-safe waiting guidance')
assert(!rules.includes('job_output('), 'WorkBuddy rules do not reference DSH-only job_output')

// Shared shell policy, WorkBuddy argument aliases ---------------------------------------------------
assert(isWorkBuddyShellTool('Bash') && isWorkBuddyShellTool('PowerShell') && isWorkBuddyShellTool('pwsh') && isWorkBuddyShellTool('execute_command'), 'WorkBuddy shell tool names normalized')
assert(!isWorkBuddyShellTool('Read') && !isWorkBuddyShellTool(undefined), 'non-shell names excluded')
const wbOpts = { timeoutKeys: ['timeoutMs', 'timeout_ms', 'timeout'], backgroundKeys: ['run_in_background', 'runInBackground'] }
assert(foregroundShellRisk({ command: 'node slow.mjs', timeout: 600000 }, wbOpts).includes('explicit timeout 600000'), 'WorkBuddy `timeout` over 30 seconds is risky')
assert(foregroundShellRisk({ command: 'node slow.mjs', timeoutMs: 600000 }, wbOpts).includes('timeoutMs'), 'WorkBuddy timeoutMs alias covered')
assert(foregroundShellRisk({ command: 'node slow.mjs', timeout_ms: 600000 }, wbOpts).includes('timeout_ms'), 'WorkBuddy timeout_ms alias covered')
assert(foregroundShellRisk({ command: 'node slow.mjs', timeout: 600000, run_in_background: true }, wbOpts) === undefined, 'WorkBuddy background call is always allowed')
assert(foregroundShellRisk({ command: 'npm test', timeout: 30000 }, wbOpts) === undefined, 'explicitly bounded <=30s call is allowed')
assert(foregroundShellRisk({ command: 'npm test' }, wbOpts).includes('package download'), 'unbounded risky foreground command denied')
assert(foregroundShellRisk({ command: 'Get-Date' }, wbOpts) === undefined, 'ordinary safe command allowed')
assert(foregroundShellRisk({ command: 'git status --short' }, wbOpts) === undefined, 'local git read allowed')
assert(foregroundShellRisk({ command: 'git fetch origin main' }, wbOpts).includes('remote git'), 'remote git denied')
assert(foregroundShellRisk({ command: 'curl https://example.invalid' }, wbOpts).includes('network'), 'network command denied')

// PreToolUse hook decision envelopes ----------------------------------------------------------------
const deny = evaluatePreToolUse({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' } })
assert(deny.hookSpecificOutput?.hookEventName === 'PreToolUse' && deny.hookSpecificOutput.permissionDecision === 'deny', 'PreToolUse denies with Claude/CodeBuddy-compatible envelope')
assert(deny.hookSpecificOutput.permissionDecisionReason.includes('blocked this foreground Bash call in WorkBuddy') && deny.hookSpecificOutput.permissionDecisionReason.includes('run_in_background: true') && !deny.hookSpecificOutput.permissionDecisionReason.includes('job_output'), 'WorkBuddy denial tells the model how to use its own background path')
assert(JSON.stringify(evaluatePreToolUse({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npm test', run_in_background: true } })) === '{}', 'background shell call passes')
assert(JSON.stringify(evaluatePreToolUse({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'Invoke-RestMethod https://example.invalid', timeout: 5000 } })) === '{}', 'bounded foreground network call passes')
assert(JSON.stringify(evaluatePreToolUse({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'README.md', timeout: 999999 } })) === '{}', 'other tools bypass shell guard')
assert(JSON.stringify(evaluatePreToolUse({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: null })) === '{}', 'malformed tool input fails open')
assert(JSON.stringify(evaluatePreToolUse(null)) === '{}', 'malformed event fails open')

// UserPromptSubmit + PostToolUse fallback with real temporary transcript files ----------------------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-workbuddy-test-'))
const transcript = path.join(tmp, 'session.jsonl')
const dataDir = path.join(tmp, 'plugin-data')
const append = record => fs.appendFileSync(transcript, JSON.stringify(record) + '\n', 'utf8')
const half = () => 0.5
try {
  const userEvent = { hook_event_name: 'UserPromptSubmit', session_id: 'sess-main', transcript_path: transcript, prompt: 'please fix the task', is_internal_continuation: false }
  const response = evaluateUserPromptSubmit(userEvent, { dataDir, now: 0, random: half })
  assert(response.continue === true && response.suppressOutput === true && response.hookSpecificOutput.hookEventName === 'UserPromptSubmit', 'UserPromptSubmit returns context envelope')
  assert(response.hookSpecificOutput.additionalContext === WORKBUDDY_RESPONSE_REMINDER_TEXT && WORKBUDDY_RESPONSE_REMINDER_TEXT.includes('before calling any tool') && WORKBUDDY_RESPONSE_REMINDER_TEXT.includes('each new human message') && WORKBUDDY_RESPONSE_REMINDER_TEXT.includes('mid-task steering'), 'every human prompt gets the unified visible-response reminder')
  assert(evaluateUserPromptSubmit({ ...userEvent, prompt: 'queued follow-up' }, { dataDir, now: 10, random: half }), 'follow-up prompt also gets reminder')
  assert(evaluateUserPromptSubmit({ ...userEvent, is_internal_continuation: true }, { dataDir, now: 20, random: half }) === undefined, 'host internal continuation is not treated as a human prompt')
  assert(evaluateUserPromptSubmit({ ...userEvent, prompt: '   ' }, { dataDir, now: 20, random: half }) === undefined, 'empty prompt skipped')
  assert(evaluateUserPromptSubmit({ ...userEvent, agent_id: 'child-1' }, { dataDir, now: 20, random: half }) === undefined, 'subagent prompt receives no reporting reminder')
  assert(CADENCE_MIN_MS === 270000 && CADENCE_MAX_MS === 330000 && nextCheckAt(0, () => 0) === 270000 && nextCheckAt(0, () => 1) <= CADENCE_MAX_MS, 'progress cadence is jittered 4.5-5.5 minutes')

  // New visible assistant text resets the timer.
  append({ type: 'reasoning', role: 'assistant', content: [{ type: 'reasoning', text: 'hidden' }] })
  append({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '我先检查配置，然后运行验证。' }] })
  append({ type: 'function_call', role: 'assistant', name: 'Bash', input: '{"command":"echo ok"}' })
  const afterVisible = evaluatePostToolUse({ hook_event_name: 'PostToolUse', session_id: 'sess-main', transcript_path: transcript, tool_name: 'Bash', tool_response: { isError: false } }, { dataDir, now: 1000, random: half })
  assert(afterVisible === undefined, 'visible progress resets instead of injecting a reminder')
  let state = readProgressState(dataDir, 'sess-main')
  assert(state.lastProgressAt === 1000 && state.nextCheckAt === 301000 && state.visibleAssistantMessages === 1, 'visible assistant text, not reasoning/tool call, resets soft timer')
  assert(evaluatePostToolUse({ hook_event_name: 'PostToolUse', session_id: 'sess-main', transcript_path: transcript, tool_name: 'Read', tool_response: {} }, { dataDir, now: 100000, random: half }) === undefined, 'no check-in before soft deadline')
  const periodic = evaluatePostToolUse({ hook_event_name: 'PostToolUse', session_id: 'sess-main', transcript_path: transcript, tool_name: 'Bash', tool_response: {} }, { dataDir, now: 301001, random: half })
  assert(periodic?.hookSpecificOutput?.hookEventName === 'PostToolUse' && periodic.hookSpecificOutput.additionalContext === WORKBUDDY_PERIODIC_REMINDER_TEXT && WORKBUDDY_PERIODIC_REMINDER_TEXT.includes('five minutes') && WORKBUDDY_PERIODIC_REMINDER_TEXT.includes('where things stand'), 'silent work gets a short PostToolUse progress reminder')
  state = readProgressState(dataDir, 'sess-main')
  assert(state.lastNudgeAt === 301001 && state.nextCheckAt === 601001, 'periodic reminder throttles and re-jitters next check')
  assert(evaluatePostToolUse({ hook_event_name: 'PostToolUse', session_id: 'sess-main', transcript_path: transcript, tool_name: 'Bash', tool_response: {} }, { dataDir, now: 302001, random: half }) === undefined, 'no repeated reminder immediately after check-in')

  // Error streak is separate from the periodic timer; a success resets it.
  const errorSession = { hook_event_name: 'PostToolUse', session_id: 'sess-errors', transcript_path: transcript, tool_name: 'Bash', tool_response: { isError: true } }
  evaluateUserPromptSubmit({ ...userEvent, session_id: 'sess-errors', prompt: 'work on errors' }, { dataDir, now: 1_000_000, random: half })
  for (let index = 0; index < 4; index += 1) assert(evaluatePostToolUse({ ...errorSession }, { dataDir, now: 1_000_000 + index * 1000, random: half }) === undefined, 'fewer than five failures do not trigger early reminder')
  const stuck = evaluatePostToolUse(errorSession, { dataDir, now: 1_005_000, random: half })
  assert(stuck?.hookSpecificOutput?.hookEventName === 'PostToolUse' && stuck.hookSpecificOutput.additionalContext.includes('failure streak is 5') && stuck.hookSpecificOutput.additionalContext.includes('Do not blindly retry'), 'five consecutive failures trigger error check-in')
  assert(evaluatePostToolUse(errorSession, { dataDir, now: 1_006_000, random: half }) === undefined, 'stuck reminder has a three-minute cooldown')
  assert(evaluatePostToolUse(errorSession, { dataDir, now: 1_185_001, random: half })?.hookSpecificOutput?.additionalContext.includes('failure streak is 7'), 'continued failures are rechecked after cooldown')
  assert(evaluatePostToolUse({ ...errorSession, tool_response: { isError: false } }, { dataDir, now: 1_186_000, random: half }) === undefined && readProgressState(dataDir, 'sess-errors').errorStreak === 0, 'successful tool result clears failure streak')

  // Subagents never get progress/state tracking.
  const subTranscript = path.join(tmp, 'child.jsonl')
  fs.writeFileSync(subTranscript, JSON.stringify({ type: 'message', role: 'assistant', content: [{ type: 'text', text: 'child progress' }] }) + '\n')
  const child = evaluatePostToolUse({ hook_event_name: 'PostToolUse', session_id: 'child-session', agent_id: 'child-1', transcript_path: subTranscript, tool_name: 'Bash', tool_response: {} }, { dataDir, now: 9_000_000, random: half })
  assert(child === undefined && readProgressState(dataDir, 'child-session') === undefined, 'subagent tool results do not create state or reminders')

  // Truncated/rotated transcript restarts at byte zero without throwing.
  fs.writeFileSync(transcript, JSON.stringify({ type: 'message', role: 'assistant', content: [{ type: 'text', text: 'rewritten' }] }) + '\n')
  assert(evaluatePostToolUse({ hook_event_name: 'PostToolUse', session_id: 'sess-main', transcript_path: transcript, tool_name: 'Bash', tool_response: {} }, { dataDir, now: 302002, random: half }) === undefined, 'rewritten smaller transcript handled')

  // CLI framing: valid JSON in -> valid JSON out/exit 0; malformed input fails open.
  const preScript = path.join(root, 'workbuddy/hooks/pre-tool-use.mjs')
  const deniedCli = JSON.parse(execFileSync(process.execPath, [preScript], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' } }), encoding: 'utf8', timeout: 5000 }))
  assert(deniedCli.hookSpecificOutput.permissionDecision === 'deny', 'PreToolUse CLI emits JSON deny')
  const malformedCli = execFileSync(process.execPath, [preScript], { input: '{not json', encoding: 'utf8', timeout: 5000 })
  assert(JSON.parse(malformedCli).constructor === Object && Object.keys(JSON.parse(malformedCli)).length === 0, 'malformed hook input fails open with {}')
  const promptScript = path.join(root, 'workbuddy/hooks/user-prompt-submit.mjs')
  const promptCli = JSON.parse(execFileSync(process.execPath, [promptScript, dataDir], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'cli-session', prompt: 'hello' }), encoding: 'utf8', timeout: 5000 }))
  assert(promptCli.hookSpecificOutput.additionalContext === WORKBUDDY_RESPONSE_REMINDER_TEXT, 'UserPromptSubmit CLI emits reminder JSON')
  const postScript = path.join(root, 'workbuddy/hooks/post-tool-use.mjs')
  const postCli = execFileSync(process.execPath, [postScript, dataDir], { input: JSON.stringify({ hook_event_name: 'PostToolUse', session_id: 'cli-session', tool_name: 'Read', tool_response: {} }), encoding: 'utf8', timeout: 5000 })
  assert(Object.keys(JSON.parse(postCli)).length === 0, 'PostToolUse CLI emits empty object when no check-in is due')
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
console.log('WorkBuddy adapter tests passed')
