// Verify the single Host response reminder at step boundaries and the foreground-shell guard.
import { apply, foregroundCommandRisk, foregroundShellGuardReason, FOREGROUND_SHELL_MAX_TIMEOUT_MS } from '../index.js'
const assert = (condition, message) => { if (!condition) throw new Error(message) }
const listeners = new Map()
const guards = []
let cleanup
let guardRemoved = false
const ctx = {
  sessionProjections: { register: async () => {} },
  systemPrompt: { getSectionOrder: () => 1000, section: () => {} },
  tools: { guard: guard => { guards.push(guard); return () => { guardRemoved = true } } },
  on: (event, listener) => { listeners.set(event, listener); return () => {} },
  agents: { list: () => [] },
  logger: { warn() {} },
  effect: fn => { cleanup = fn() },
}
await apply(ctx)
const preStep = listeners.get('agent/pre-step')
assert(typeof preStep === 'function' && guards.length === 1, 'pre-step listener and monotonic guard registered')
const mainAgent = { id: 'main', session: { header: { origin: 'main' } } }
const subagent = { id: 'child', session: { header: { origin: 'subagent' } } }
const human = (text, id = 'u1') => ({ id, role: 'user', source: { kind: 'user', form: 'message' }, content: [{ type: 'text', text }] })
const notice = { id: 'n1', role: 'user', source: { kind: 'dsh-enhancements-progress', form: 'notice' }, content: [{ type: 'text', text: 'check-in' }] }
const invoke = async (payload, base) => preStep(payload, async () => base)

const initial = { kind: 'enter', messages: [human('do the task')], startsRequestSeries: true }
const initialResult = await invoke({ agent: mainAgent }, initial)
assert(initialResult !== initial && initial.messages.length === 1 && initialResult.startsRequestSeries === true, 'initial human prompt keeps the original message and decision fields without mutating input')
assert(initialResult.messages.length === 2 && initialResult.messages[0] === initial.messages[0], 'one reminder appended after the human prompt')
const reminder = initialResult.messages[1]
assert(reminder.role === 'user' && reminder.source.kind === 'dsh-enhancements-user-response' && reminder.source.form === 'notice' && reminder.source.summary === 'Respond to user first', 'reminder is a plugin notice, not a fake human message')
assert(reminder.content[0].text.includes('first reply visibly') && reminder.content[0].text.includes('specific request') && reminder.content[0].text.includes('new, resumed or queued request') && reminder.content[0].text.includes('mid-task steering'), 'one reminder covers initial, follow-up, queued and steering prompts')

for (const [label, text] of [['follow-up', 'one more change'], ['queued prompt', 'queued task'], ['steering', 'please stop and check this']]) {
  const result = await invoke({ agent: mainAgent }, { kind: 'enter', messages: [human(text)] })
  assert(result.messages.length === 2 && result.messages[1].source.kind === 'dsh-enhancements-user-response', `${label} receives a visible-response reminder`)
}
const multiple = await invoke({ agent: mainAgent }, { kind: 'enter', messages: [human('one', 'u1'), human('two', 'u2')] })
assert(multiple.messages.length === 3 && multiple.messages.filter(message => message.source?.kind === 'dsh-enhancements-user-response').length === 1, 'several messages in one step get exactly one combined reminder')
const withBoth = await invoke({ agent: mainAgent }, { kind: 'enter', messages: [human('steer'), notice] })
assert(withBoth.messages.length === 3 && withBoth.messages.filter(message => message.source?.kind === 'dsh-enhancements-user-response').length === 1 && withBoth.messages.some(message => message.source?.kind === 'dsh-enhancements-progress'), 'non-human context does not trigger or suppress the human reminder')
const onlyNotice = { kind: 'enter', messages: [notice], startsRequestSeries: true }
assert(await invoke({ agent: mainAgent }, onlyNotice) === onlyNotice, 'plugin or tool context without a human prompt is unchanged')
assert(await invoke({ agent: mainAgent }, { kind: 'enter', messages: [] }) !== undefined, 'empty step handled')
const rejected = { kind: 'reject' }
assert(await invoke({ agent: mainAgent }, rejected) === rejected, 'rejected step is preserved')
const subResult = await invoke({ agent: subagent }, initial)
assert(subResult === initial && subResult.messages.length === 1, 'subagent never gets the response reminder')
const parentSessionSide = await invoke({ agent: { id: 'side', session: { header: { origin: 'side' } } } }, { kind: 'enter', messages: [human('follow up')] })
assert(parentSessionSide.messages.length === 2, 'side conversations remain user-facing')
const already = { kind: 'enter', messages: [human('again'), reminder] }
assert(await invoke({ agent: mainAgent }, already) === already, 'an already attached reminder is not duplicated')

// Foreground-shell monotonic guard: deny only high-confidence blocking calls.
const call = (name, args) => ({ name, arguments: args, signal: new AbortController().signal })
assert(FOREGROUND_SHELL_MAX_TIMEOUT_MS === 30_000, 'guard threshold is 30 seconds')
const huge = foregroundShellGuardReason(call('pwsh', { description: 'fetch with retries', command: 'node slow-fetch.mjs', timeoutMs: 600_000 }))
assert(typeof huge === 'string' && huge.includes('timeoutMs 600000') && huge.includes('run_in_background: true') && huge.includes('job_output(wait: true, timeout_ms: 30000)'), 'long explicit foreground timeout is denied with the interruptible alternative')
assert(foregroundShellGuardReason(call('pwsh', { command: 'node slow-fetch.mjs', timeoutMs: 600_000, run_in_background: true })) === undefined, 'same long call is allowed in background')
assert(foregroundShellGuardReason(call('pwsh', { command: 'npm test', timeoutMs: 30000 })) === undefined, 'explicitly bounded 30-second foreground call is allowed')
for (const [name, args, phrase] of [
  ['pwsh', { command: 'Invoke-RestMethod -Uri https://api.github.com/user -Headers $h -TimeoutSec 30' }, 'network request'],
  ['pwsh', { command: 'npm --prefix $p test' }, 'package download'],
  ['bash', { command: 'npm test' }, 'package download'],
  ['pwsh', { command: 'git -C repo fetch origin main' }, 'remote git operation'],
  ['pwsh', { command: 'pytest -q' }, 'test runner'],
  ['bash', { command: 'cargo build --release' }, 'build or test'],
  ['pwsh', { command: 'Start-Sleep -Seconds 60' }, 'sleep longer'],
  ['bash', { command: 'sleep 45s' }, 'sleep longer'],
  ['pwsh', { command: 'while ($true) { Start-Sleep -Seconds 1; Invoke-RestMethod https://example.invalid }' }, 'loop'],
  ['pwsh', { command: 'Start-Sleep -Seconds $delay' }, 'unknown duration'],
  ['pwsh', { command: 'timeout /t 90' }, 'sleep longer'],
]) {
  const reason = foregroundShellGuardReason(call(name, args))
  assert(typeof reason === 'string' && reason.toLowerCase().includes(phrase.toLowerCase()), `${name} risky foreground call denied: ${reason}`)
  assert(reason.includes('cannot yield to user steering') && reason.includes('run_in_background: true'), 'denial explains why and gives corrective action')
}
for (const [name, args] of [
  ['pwsh', { command: 'Get-ChildItem -Name | Select-Object -First 3' }],
  ['bash', { command: 'git status --short --branch' }],
  ['pwsh', { command: 'Start-Sleep -Milliseconds 100' }],
  ['pwsh', { command: 'Invoke-RestMethod https://example.invalid', timeoutMs: 5000 }],
  ['pwsh', { command: 'Get-Date', timeoutMs: -1 }],
  ['read', { file_path: 'README.md', timeoutMs: 999_999 }],
  ['workflow', { script: 'fetch()', timeoutMs: 600_000 }],
]) assert(foregroundShellGuardReason(call(name, args)) === undefined, `allowed safe/non-shell call: ${name} ${JSON.stringify(args)}`)
assert(foregroundShellGuardReason(call('pwsh', { command: '' })) === undefined, 'empty command ignored')
assert(foregroundCommandRisk('') === undefined, 'blank command has no static risk')
assert(guards[0](call('pwsh', { command: 'curl https://example.invalid' }))?.includes('network request'), 'registered monotonic guard uses the same policy')
assert(guards[0](call('read', { file_path: 'README.md' })) === undefined, 'registered guard allows other tools')
cleanup?.()
assert(guardRemoved === true, 'plugin cleanup removes the foreground guard')
console.log('user-response step boundary and foreground guard tests passed')
