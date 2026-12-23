/**
 * Host half of the local DSH enhancements.
 *
 * The jobs tools already receive a short model-authored `description` for
 * every pwsh/bash call, but the job registry labels the task with `command`.
 * This projection joins the two logged facts (`tool/call` arguments and the
 * `job/registered` lifecycle record) so the Client can show the human
 * description without changing the registry's model-facing labels or touching
 * the log format. It is derived state only: replaying a Session's log rebuilds
 * the same mapping.
 */
import { randomUUID } from 'node:crypto'

export const inject = ['sessionProjections', 'systemPrompt', 'agents']

/**
 * Soft fallback cadence: around five minutes of silence, jittered per turn and
 * after each visible update so it is a gentle reminder rather than a rigid
 * clock. Natural milestone updates from the model remain the primary cadence.
 */
const PROGRESS_CADENCE_MIN_MS = 4.5 * 60_000
const PROGRESS_CADENCE_MAX_MS = 5.5 * 60_000
/** A stuck retry loop is the only reason to speak up sooner than the soft cadence. */
const PROGRESS_ERROR_STREAK_LIMIT = 5
/** Minimum gap between two stuck-loop reminders. */
const PROGRESS_ERROR_NUDGE_GAP_MS = 3 * 60_000
const PROGRESS_REMINDER_KIND = 'dsh-enhancements-progress'
const STEER_RESPONSE_REMINDER_KIND = 'dsh-enhancements-steer-response'

function nextProgressCheckAt(now) {
  return now + PROGRESS_CADENCE_MIN_MS
    + Math.random() * (PROGRESS_CADENCE_MAX_MS - PROGRESS_CADENCE_MIN_MS)
}

// The projection registry only asks its schemas for `parse` (the Zod surface).
// These small validators keep the bundle dependency-free while still rejecting
// a corrupt persisted checkpoint instead of handing malformed data to the UI.
const invalid = (what, value) => {
  throw new TypeError(`invalid ${what}: ${JSON.stringify(value)?.slice(0, 200)}`)
}

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)

function parseStringMap(value, what) {
  if (!isRecord(value)) invalid(what, value)
  for (const [key, text] of Object.entries(value)) {
    if (typeof text !== 'string') invalid(`${what} entry`, { key, value: text })
  }
  return value
}

function parseJobsView(value) {
  if (!isRecord(value) || !isRecord(value.jobs)) invalid('job descriptions view', value)
  parseStringMap(value.jobs, 'job descriptions')
  return value
}

function parseState(value) {
  if (!isRecord(value) || !isRecord(value.view)) invalid('job descriptions state', value)
  parseStringMap(value.pending, 'pending descriptions')
  parseJobsView(value.view)
  return value
}

const stateSchema = { parse: parseState }
const viewSchema = { parse: parseJobsView }

const TOOL_KINDS = new Set(['pwsh', 'bash'])

/** Collapse whitespace so the row label always stays one readable line. */
function oneLine(text, maxChars = 500) {
  const normalized = text.replace(/\s+/g, ' ').trim()
  return normalized.length > maxChars ? `${normalized.slice(0, maxChars - 1)}…` : normalized
}

/** Read the display description from a pwsh/bash tool call, if it is usable. */
function descriptionFromCall(event) {
  if (event.type !== 'tool/call' || !TOOL_KINDS.has(event.data.name)) return undefined
  let args
  try {
    args = JSON.parse(event.data.arguments)
  } catch {
    return undefined
  }
  if (args === null || typeof args !== 'object' || typeof args.description !== 'string') return undefined
  const description = oneLine(args.description)
  return description.length === 0 ? undefined : description
}

/**
 * Fold one committed Session event. Unrelated events return the same state
 * reference; a pending-description change keeps the published view reference
 * stable so the Client is not notified until a job actually gets a summary.
 */
export function applyJobDescriptionEvent(state, event) {
  switch (event.type) {
    case 'tool/call': {
      const description = descriptionFromCall(event)
      if (description === undefined) return state
      return { ...state, pending: { ...state.pending, [event.data.callId]: description } }
    }
    case 'job/registered': {
      const data = event.data
      if (!TOOL_KINDS.has(data.kind)) return state
      const callId = data.toolCall?.callId
      const rootCallId = data.toolCall?.rootCallId
      const description = (callId === undefined ? undefined : state.pending[callId])
        ?? (rootCallId === undefined ? undefined : state.pending[rootCallId])
      if (description === undefined) return state
      const pending = { ...state.pending }
      if (callId !== undefined) delete pending[callId]
      if (rootCallId !== undefined) delete pending[rootCallId]
      const jobs = {
        ...state.view.jobs,
        [data.jobId]: description,
      }
      return { pending, view: { jobs } }
    }
    case 'tool/result': {
      const callId = event.data.message?.toolCallId
      if (callId === undefined || !Object.hasOwn(state.pending, callId)) return state
      const pending = { ...state.pending }
      delete pending[callId]
      return { ...state, pending }
    }
    default:
      return state
  }
}

/** Host-side projection definition registered on `ctx.sessionProjections`. */
export const jobDescriptionsProjection = {
  key: 'jobDescriptions',
  stateVersion: 1,
  stateSchema,
  init: () => ({ pending: {}, view: { jobs: {} } }),
  apply: applyJobDescriptionEvent,
  wire: {
    viewSchema,
    view: state => state.view,
    summary: false,
  },
}

/** Build the model-facing reminder text for one check-in reason. */
export function progressReminderText(reason, state) {
  const head = '[Progress check-in — internal system reminder; do not mention this reminder itself] '
  const ask = 'In your next ordinary assistant reply text (not only hidden reasoning), write one or two concise sentences in the user’s current language covering: what you have completed or learned and where you are now, what you are doing or waiting for now, and any error, blocker, or change of plan. Then continue the task.'
  if (reason === 'errors') {
    return head
      + `The last ${state.errorStreak} tool results failed without a visible progress update to the user. `
      + 'Before running another tool, tell the user which tool or step is failing, what you tried, and whether you are stuck repeating the same attempt. '
      + 'Do not blindly repeat the same failing action: if the same or a similar error has failed twice, change your approach or clearly report the blocker and what you need.'
  }
  const seconds = Math.max(1, Math.round(state.silentMs / 1000))
  return head
    + `About ${Math.round(seconds / 60)} minutes have passed since your last visible progress update in the chat. `
    + ask
    + ' If you are beginning a new major stage, also say in one sentence what you are about to do next; do not narrate routine tool calls or small steps. If you are waiting on a long-running command, name it and say how long you expect to wait.'
}

/** Create one immutable user-role context message for `agent.inject`. */
export function createProgressReminder(message, summary = 'Progress check-in') {
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: Object.freeze([Object.freeze({ type: 'text', text: message })]),
    source: Object.freeze({ kind: PROGRESS_REMINDER_KIND, form: 'notice', summary }),
  })
}

/** Ask the model to acknowledge a mid-turn user steer and report current status before continuing tools. */
export function createSteeringResponseReminder() {
  const text = '[Response to steering — internal system reminder; do not mention this reminder itself] '
    + 'The user just sent you a steering message while you were working. '
    + 'Before calling any tool or silently continuing the previous plan, first reply directly in ordinary assistant text in the user’s current language. '
    + 'In one to three concise sentences: acknowledge their message and what it asks, briefly report your current state (what you were doing or waiting for and where it stands), and say whether or how you will adjust your next action. '
    + 'Then continue the task. Do not acknowledge only in hidden reasoning and do not leave the user without a visible response.'
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: Object.freeze([Object.freeze({ type: 'text', text })]),
    source: Object.freeze({ kind: STEER_RESPONSE_REMINDER_KIND, form: 'notice', summary: 'Response to steering' }),
  })
}

export async function apply(ctx) {
  await ctx.sessionProjections.register(jobDescriptionsProjection)
  // Progress belongs in the conversation itself: interim assistant text is a
  // normal durable reply that Chat keeps visible while the turn is running.
  ctx.systemPrompt.section({
    name: 'dsh-enhancements:progress-narration',
    order: ctx.systemPrompt.getSectionOrder('TOOL_PWSH') + 2,
    text: 'Progress communication in chat (for long, multi-step work): use ordinary assistant messages that the user sees directly in the conversation. There are two distinct kinds. '
      + '1) Major-stage opening — when you are about to begin a new major stage or switch phase (for example: understanding the problem → implementing a change → running tests/verification → packaging or delivery; starting a distinct subgoal; or changing strategy after a blocker), first write one short sentence saying what you are about to do next and why. Do this at the opening of a major stage only: not before every tool call, not for each small step, and not for routine reads, edits, or retries within the same stage. The first major stage of a non-trivial task should open with this next-action sentence as well. '
      + '2) Periodic status update — about every 5 minutes at natural checkpoints, write one or two short sentences in the user’s current language reporting where things stand: what you have completed or learned, what you are doing or waiting for now, and any error, blocker, or change of plan. Timing is a soft guide, not a fixed clock; quick tasks need no extra status update. '
      + 'If a new major stage begins at the same time as a periodic status update, combine both in one message: current status plus what you are about to do next; do not say it twice. '
      + '3) Response to steering — whenever the user sends you a steering message while you are working, before calling any further tool or silently continuing the previous plan, first send a concise ordinary assistant reply that acknowledges what the user asked, reports where you currently are (what you were doing or waiting for and its status), and says how you will adjust your next action. Then continue. This is a direct response to the user and must be visible chat text, not only hidden reasoning. '
      + 'Put every update in normal assistant reply text, not only in hidden reasoning. Keep the same turn going immediately after the update when further work is needed. '
      + 'If you are waiting on a long script or task, mention it at the next natural update with the expected wait. Do not fight the same error silently: when repeated attempts fail for the same reason, stop blind retries, change approach, and tell the user what is failing and what you will try next. '
      + 'An internal progress check-in message from this plugin may arrive between steps: follow it immediately with a visible assistant text update before calling more tools. '
      + 'Do not repeat unchanged status and do not reveal private step-by-step chain-of-thought; report observable progress only. The final reply still gives the complete result.',
  })
  // Built-in job_output(wait:true) already returns early when a user steer is
  // inserted into the next-step inbox, without cancelling the background job.
  // Foreground shell waits do not have that release path, so keep long work
  // on the interruptible route and explain how to treat an early yield.
  ctx.systemPrompt.section({
    name: 'dsh-enhancements:interruptible-waits',
    order: ctx.systemPrompt.getSectionOrder('TOOL_PWSH') + 1,
    text: 'Waiting and user steering: for scripts, builds, tests, or other long-running work, start the process with run_in_background: true, then wait with job_output(wait: true, timeout_ms: 30000). '
      + 'Do not put long sleeps or blocking polls in a foreground pwsh/bash call: those calls cannot yield to user guidance. '
      + 'job_output waits return early with "[status: running, user steered]" when the user steers; the background job is NOT cancelled. '
      + 'When that happens, read the user message, respond to their new guidance promptly, keep the job alive when it is still useful, and collect its output later with job_output instead of restarting it.',
  })

  // Timers alone cannot make a streaming model speak, but they can deliver a
  // gentle check-in to the next step boundary after roughly five silent
  // minutes, or earlier when a retry loop is clearly stuck. The reminder is
  // plugin context (not a user message), so it never releases a job wait.
  const trackers = new Map()
  const trackerFor = sessionId => {
    const key = String(sessionId)
    let state = trackers.get(key)
    if (state === undefined) {
      const now = Date.now()
      state = {
        lastProgressAt: now,
        lastNudgeAt: 0,
        errorStreak: 0,
        streaming: false,
        nextCheckAt: nextProgressCheckAt(now),
      }
      trackers.set(key, state)
    }
    return state
  }

  ctx.on('session/event', (session, event) => {
    if (session.header?.origin === 'subagent') return
    const key = String(session.id)
    switch (event.type) {
      case 'turn/start': {
        const now = Date.now()
        trackers.set(key, {
          lastProgressAt: now,
          lastNudgeAt: 0,
          errorStreak: 0,
          streaming: false,
          nextCheckAt: nextProgressCheckAt(now),
        })
        break
      }
      case 'assistant/message': {
        const state = trackers.get(key)
        if (state === undefined) break
        const blocks = event.data?.message?.content
        const hasVisibleText = Array.isArray(blocks)
          && blocks.some(block => block?.type === 'text' && typeof block.text === 'string' && block.text.trim().length > 0)
        if (hasVisibleText) {
          const now = Date.now()
          state.lastProgressAt = now
          state.errorStreak = 0
          state.nextCheckAt = nextProgressCheckAt(now)
        }
        break
      }
      case 'tool/result': {
        const state = trackers.get(key)
        if (state === undefined) break
        if (event.data?.message?.isError === true) state.errorStreak += 1
        else state.errorStreak = 0
        break
      }
      case 'user/message': {
        // Human input (including a steer) takes priority over check-ins.
        if (event.data?.source?.kind !== 'user') break
        const state = trackers.get(key)
        if (state === undefined) break
        const now = Date.now()
        state.lastProgressAt = now
        state.errorStreak = 0
        state.nextCheckAt = nextProgressCheckAt(now)
        break
      }
      case 'turn/end': {
        trackers.delete(key)
        break
      }
      default:
        break
    }
  })

  ctx.on('agent/inbox/inserted', ({ agent, message }) => {
    if (message?.source?.kind !== 'user') return
    const state = trackers.get(String(agent.id))
    if (state === undefined) return
    const now = Date.now()
    state.lastProgressAt = now
    state.errorStreak = 0
    state.nextCheckAt = nextProgressCheckAt(now)
    // Only next-step input is a steering interjection into the active turn;
    // next-turn followups must not be acknowledged twice or interrupt tools.
    const isCurrentStepSteer = agent.inbox?.nextStep?.some(pending => pending.id === message.id) === true
    if (isCurrentStepSteer && !agent.inbox.nextStep.some(pending => pending.source?.kind === STEER_RESPONSE_REMINDER_KIND)) {
      try {
        agent.inject(createSteeringResponseReminder())
      } catch (error) {
        ctx.logger?.warn?.(`dsh-enhancements: steering response reminder could not be injected: ${String(error)}`)
      }
    }
  })

  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    const state = trackers.get(String(agent.id))
    if (state === undefined) return
    if (frame?.type === 'start') state.streaming = true
    else if (frame?.type === 'end') state.streaming = false
  })

  ctx.on('session/disposed', session => {
    trackers.delete(String(session.id))
  })

  // HMR may reload this plugin in the middle of a running turn; adopt those
  // turns now instead of waiting for a turn/start event that already passed.
  for (const agent of ctx.agents.list()) {
    if (agent.status === 'running' && agent.session?.header?.origin !== 'subagent') trackerFor(agent.id)
  }

  const timer = setInterval(() => {
    const now = Date.now()
    for (const agent of ctx.agents.list()) {
      if (agent.status !== 'running') continue
      const key = String(agent.id)
      const state = trackers.get(key)
      if (state === undefined || state.streaming) continue
      const silentMs = Math.max(0, now - state.lastProgressAt)
      const stuckInRetryLoop = state.errorStreak >= PROGRESS_ERROR_STREAK_LIMIT
        && now - state.lastNudgeAt >= PROGRESS_ERROR_NUDGE_GAP_MS
      const reason = stuckInRetryLoop ? 'errors' : now >= state.nextCheckAt ? 'time' : undefined
      if (reason === undefined) continue
      try {
        if (agent.inbox?.nextStep?.some(message => message?.source?.kind === PROGRESS_REMINDER_KIND)) continue
        const summary = reason === 'errors' ? 'Progress check-in: repeated failures' : 'Progress check-in: periodic'
        agent.inject(createProgressReminder(progressReminderText(reason, {
          errorStreak: state.errorStreak,
          silentMs,
        }), summary))
        state.lastNudgeAt = now
        state.nextCheckAt = nextProgressCheckAt(now)
      } catch (error) {
        ctx.logger?.warn?.(`dsh-enhancements: progress check-in could not be injected: ${String(error)}`)
      }
    }
  }, 1_500)
  timer.unref?.()
  ctx.effect(() => () => {
    clearInterval(timer)
    trackers.clear()
  }, 'dsh-enhancements: progress check-in timer')
}
