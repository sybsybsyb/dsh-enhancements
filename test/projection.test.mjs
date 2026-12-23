// Pure checks for the jobDescriptions projection fold; no DSH runtime or dependencies needed.
import fs from 'node:fs'
const source = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
const mod = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
const assert = (condition, message) => { if (!condition) throw new Error(message) }
let s = mod.jobDescriptionsProjection.init()
const call = { type: 'tool/call', data: { callId: 'c1', name: 'pwsh', arguments: JSON.stringify({ description: '  Generate   quarterly report ', command: 'python report.py', run_in_background: true }) } }
s = mod.applyJobDescriptionEvent(s, call)
const viewBefore = s.view
assert(Object.keys(s.view.jobs).length === 0, 'job visible before registration')
s = mod.applyJobDescriptionEvent(s, { type: 'tool/call', data: { callId: 'c2', name: 'read', arguments: '{"path":"x"}' } })
assert(s.view === viewBefore, 'irrelevant tool changed view')
s = mod.applyJobDescriptionEvent(s, { type: 'job/registered', data: { jobId: 'pwsh-1', kind: 'pwsh', label: 'python report.py', toolCall: { callId: 'c1', rootCallId: 'c1' } } })
assert(s.view.jobs['pwsh-1'] === 'Generate quarterly report', 'wrong description: ' + JSON.stringify(s.view))
assert(Object.keys(s.pending).length === 0, 'pending not cleared')
const viewAfter = s.view
s = mod.applyJobDescriptionEvent(s, { type: 'tool/result', data: { message: { toolCallId: 'c1' } } })
assert(s.view === viewAfter, 'tool/result changed published view')
let s2 = mod.applyJobDescriptionEvent(mod.jobDescriptionsProjection.init(), { type: 'tool/call', data: { callId: 'c3', name: 'bash', arguments: '{"description":"Run tests","command":"npm test"}' } })
s2 = mod.applyJobDescriptionEvent(s2, { type: 'job/registered', data: { jobId: 'bash-1', kind: 'bash', label: 'npm test', toolCall: { callId: 'c3', rootCallId: 'c3' } } })
assert(s2.view.jobs['bash-1'] === 'Run tests', 'bash mapping failed')
let s3 = mod.applyJobDescriptionEvent(mod.jobDescriptionsProjection.init(), { type: 'tool/call', data: { callId: 'c4', name: 'pwsh', arguments: '{"description":"bad args"}' } })
s3 = mod.applyJobDescriptionEvent(s3, { type: 'tool/result', data: { message: { toolCallId: 'c4' } } })
assert(Object.keys(s3.pending).length === 0, 'rejected call pending leak')
let s4 = mod.applyJobDescriptionEvent(mod.jobDescriptionsProjection.init(), { type: 'job/registered', data: { jobId: 'pwsh-2', kind: 'pwsh', label: 'echo old', toolCall: { callId: 'missing', rootCallId: 'missing' } } })
assert(Object.keys(s4.view.jobs).length === 0, 'fallback added unexpected job')
const clientSource = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
assert(!clientSource.includes('conversation.input.dock'), 'no floating progress dock is registered')
assert(!clientSource.includes('LiveProgressDock'), 'no progress HUD implementation remains')
assert(source.includes('timeout_ms: 30000') && !source.includes('timeout_ms: 15000'), 'wait guidance keeps the 30-second timeout')
assert(!source.includes('STEP_OPENING_REMINDER_KIND') && !source.includes('dsh-enhancements-step-opening') && !source.includes('needsStepOpening'), 'no automatic per-step tool lead-in reminder remains')
assert(source.includes('Respond to EVERY human-authored user prompt first') && source.includes('This covers the initial request and every follow-up') && source.includes('Major-stage opening') && source.includes('Do not narrate every tool call') && source.includes('Periodic status update'), 'prompt consolidates every-user-prompt response, major-stage and periodic communication')
assert(source.includes('agent/pre-step') && source.includes('dsh-enhancements-user-response') && source.includes('createUserResponseReminder') && !source.includes('dsh-enhancements-steer-response'), 'one generic pre-step reminder replaces the separate steering-only reminder')
console.log('projection and portability tests passed')
