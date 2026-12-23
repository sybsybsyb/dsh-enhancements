// Pure checks for reminder construction and the relaxed cadence copy.
import { progressReminderText, createProgressReminder, createSteeringResponseReminder, jobDescriptionsProjection } from '../index.js'
const assert = (condition, message) => { if (!condition) throw new Error(message) }
const time = progressReminderText('time', { silentMs: 300_000 })
assert(time.includes('About 5 minutes') && time.includes('ordinary assistant reply text') && time.includes('do not mention'), 'time reminder')
assert(!time.includes('tool calls since'), 'no tool-count cadence')
assert(!/prefer short|or shorter/i.test(time), 'no shortened-wait advice in time reminder')
assert(time.includes('where things stand') && time.includes('what you are doing or waiting for now') && time.includes('new major stage'), 'periodic reminder asks for current status and optionally the next major action')
const errors = progressReminderText('errors', { errorStreak: 5 })
assert(errors.includes('last 5 tool results failed') && errors.includes('Do not blindly retry'), 'error reminder')
const reminder = createProgressReminder(errors, 'Progress check-in: repeated failures')
assert(reminder.role === 'user' && reminder.source.kind === 'dsh-enhancements-progress' && reminder.source.form === 'notice' && reminder.source.summary === 'Progress check-in: repeated failures' && reminder.content[0].text === errors && typeof reminder.id === 'string' && Object.isFrozen(reminder), 'reminder shape')
assert(!('createStepOpeningReminder' in await import('../index.js')), 'no per-tool-call step-opening reminder is exported')
const steer = createSteeringResponseReminder()
assert(steer.role === 'user' && steer.source.kind === 'dsh-enhancements-steer-response' && steer.source.form === 'notice' && steer.source.summary === 'Response to steering', 'steering reminder shape')
assert(steer.content[0].text.includes('Before calling any tool') && steer.content[0].text.includes('acknowledge each new message') && steer.content[0].text.includes('current state') && steer.content[0].text.includes('ordinary assistant text'), 'steering reminder asks for an immediate visible acknowledgement and status report')
assert(Object.isFrozen(steer) && Object.isFrozen(steer.content) && Object.isFrozen(steer.source), 'steering reminder frozen')
assert(jobDescriptionsProjection.key === 'jobDescriptions', 'projection unaffected')
console.log('progress reminder builder tests passed')
