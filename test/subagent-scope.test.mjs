// Verify progress/steering prompt sections resolve to empty text for subagent sessions only.
import { apply } from '../index.js'
const assert = (condition, message) => { if (!condition) throw new Error(message) }
const sections = []
const guards = []
let cleanup
const ctx = {
  sessionProjections: { register: async () => {} },
  systemPrompt: { getSectionOrder: () => 1000, section: section => { sections.push(section) } },
  tools: { guard: guard => { guards.push(guard); return () => {} } },
  on: () => () => {},
  agents: { list: () => [] },
  logger: { warn() {} },
  effect: fn => { cleanup = fn() },
}
await apply(ctx)
assert(sections.length === 2, 'two prompt sections registered')
assert(guards.length === 1 && typeof guards[0] === 'function', 'one monotonic foreground-shell guard registered')
const [progress, waits] = sections
for (const section of sections) assert(typeof section.text === 'function', `${section.name} text is evaluated per session assembly`)
const subagent = { session: { header: { origin: 'subagent' } } }
assert(progress.text(subagent) === '' && waits.text(subagent) === '', 'both progress and wait/steering instructions are empty for subagents')
const main = progress.text({ session: { header: {} } })
assert(main.includes('Respond to EVERY human-authored user prompt first') && main.includes('Major-stage opening') && main.includes('Periodic status update'), 'main agent still receives progress instructions')
assert(waits.text({ session: { header: {} } }).includes('timeout_ms: 30000'), 'main agent still receives original wait guidance')
assert(progress.text({ session: { header: { origin: 'side' } } }).includes('Major-stage opening'), 'side conversations remain user-facing')
assert(progress.text({ session: { header: { origin: 'rewind' } } }).includes('Major-stage opening'), 'rewind conversations remain user-facing')
assert(progress.text({}).includes('Major-stage opening'), 'registry-only presentation remains available without a session')
cleanup?.()
console.log('subagent prompt scope tests passed')
