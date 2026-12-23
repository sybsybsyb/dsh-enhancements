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

export const inject = ['sessionProjections', 'systemPrompt', 'agents', 'tools']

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
const USER_RESPONSE_REMINDER_KIND = 'dsh-enhancements-user-response'

/** Foreground shell calls above this explicit timeout are denied before dispatch. */
export const FOREGROUND_SHELL_MAX_TIMEOUT_MS = 30_000

const FOREGROUND_SHELL_TOOLS = new Set(['pwsh', 'bash'])

// Conservative static signals for commands that commonly block on networks,
// downloads, builds, tests or long waits. A foreground call carrying an
// explicit timeout at or below the threshold is already bounded and allowed.
const FOREGROUND_COMMAND_RISKS = [
  {
    label: 'network request or remote transfer',
    pattern: /(?<![\w-])(?:Invoke-RestMethod|Invoke-WebRequest|irm|iwr|curl(?:\.exe)?|wget(?:\.exe)?|Start-BitsTransfer|Test-NetConnection|Test-Connection|ssh|scp|sftp|rsync|ftp)(?![\w-])/i,
  },
  {
    label: 'remote git operation',
    pattern: /(?<![\w-])git(?:\.exe)?\b[^|;&\r\n]*\s(?:clone|fetch|pull|push|ls-remote)\b/i,
  },
  {
    label: 'package download, install or script',
    pattern: /(?<![\w-])(?:npm|pnpm|yarn|bun|deno)\b[^|;&\r\n]*\s(?:test|run|start|build|dev|install|i|ci|add|update|upgrade|publish|view|info|search|create|init|dlx|exec|link|audit|outdated)\b/i,
  },
  {
    label: 'package or environment download/install',
    pattern: /(?<![\w-])(?:pip|pip3|uv|poetry|pipx|conda|mamba)\b[^|;&\r\n]*\s(?:install|download|sync|add|update|upgrade|lock|create|run)\b/i,
  },
  {
    label: 'test runner or long build/test command',
    pattern: /(?<![\w-])(?:pytest|tox|nox|jest|vitest|mocha|playwright\s+test|cypress\s+run)\b/i,
  },
  {
    label: 'compiler, build or test command',
    pattern: /(?<![\w-])(?:cargo|go|dotnet|mvn|mvnw|gradle|gradlew|bazel|make|gmake|cmake|ninja|msbuild|tsc|webpack|rollup|esbuild)\b[^|;&\r\n]*\s(?:test|build|run|package|install|verify|clean|publish|deploy|bench|compile)\b/i,
  },
  {
    label: 'system package download or installer',
    pattern: /(?<![\w-])(?:winget|choco|chocolatey|scoop|apt|apt-get|yum|dnf|brew|pacman|apk)\b[^|;&\r\n]*\s(?:install|update|upgrade|add|download|search|show|remove|uninstall)\b/i,
  },
  {
    label: 'container build, pull or run',
    pattern: /(?<![\w-])(?:docker|podman)\b[^|;&\r\n]*\s(?:build|pull|push|run|up|image\s+build|image\s+pull)\b/i,
  },
]

function nextProgressCheckAt(now) {
  return now + PROGRESS_CADENCE_MIN_MS
    + Math.random() * (PROGRESS_CADENCE_MAX_MS - PROGRESS_CADENCE_MIN_MS)
}

const SLEEP_UNIT_MS = {
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
}

/** Detect explicit or unbounded shell waits that are likely to block the turn. */
function foregroundWaitRisk(command) {
  const sleeps = []
  for (const match of command.matchAll(/\bStart-Sleep\b[^;\r\n|}]*?\s+-(Milliseconds|Seconds|Minutes|Hours)\s+(\d+(?:\.\d+)?)/gi)) {
    const unit = match[1].toLowerCase()
    sleeps.push(Number(match[2]) * SLEEP_UNIT_MS[unit === 'milliseconds' ? 'ms' : unit === 'seconds' ? 's' : unit === 'minutes' ? 'm' : 'h'])
  }
  for (const match of command.matchAll(/\bStart-Sleep\b\s+(\d+(?:\.\d+)?)\b/gi)) sleeps.push(Number(match[1]) * 1000)
  for (const match of command.matchAll(/(?<![\w-])sleep\s+(\d+(?:\.\d+)?)(ms|s|m|h|d)?\b/gi)) {
    sleeps.push(Number(match[1]) * SLEEP_UNIT_MS[(match[2] ?? 's').toLowerCase()])
  }
  for (const match of command.matchAll(/\btimeout(?:\.exe)?\s+\/t\s+(\d+)\b/gi)) sleeps.push(Number(match[1]) * 1000)
  if (sleeps.some(ms => ms > FOREGROUND_SHELL_MAX_TIMEOUT_MS)) return 'a shell sleep longer than the 30-second foreground limit'
  if (/\bStart-Sleep\b[^;\r\n|}]*?(?:\$\w+|\$\{[^}]+\}|%\w+%)/i.test(command)
    || /(?<![\w-])sleep\s+(?:\$\w+|\$\{[^}]+\}|%\w+%)/i.test(command)) return 'a shell sleep with an unknown duration'
  const hasSleep = /\bStart-Sleep\b/i.test(command) || /(?<![\w-])sleep\s+\d/i.test(command)
  if (hasSleep && /(?:\bwhile\s*\(|\bfor\s*\(|\bforeach\s*\(|\bfor\s+\w+\s+in\b|\bdo\s*\{?|\buntil\b)/i.test(command)) {
    return 'a sleep or wait inside a loop that may run for a long or unbounded time'
  }
  return undefined
}

/** Return the first high-confidence blocking signal found in a foreground shell command. */
export function foregroundCommandRisk(command) {
  if (typeof command !== 'string' || command.trim().length === 0) return undefined
  const wait = foregroundWaitRisk(command)
  if (wait !== undefined) return wait
  for (const { label, pattern } of FOREGROUND_COMMAND_RISKS) {
    if (pattern.test(command)) return label
  }
  return undefined
}

/**
 * Synchronous monotonic guard for `ctx.tools.guard()`.
 *
 * It never rewrites a command or starts a job on the model's behalf. It only
 * denies a foreground pwsh/bash call likely to block and tells the model how
 * to rerun it on the interruptible background path. An explicit timeout at or
 * below 30 seconds is already bounded, and run_in_background is always allowed.
 */
export function foregroundShellGuardReason(execution) {
  if (!isRecord(execution) || !FOREGROUND_SHELL_TOOLS.has(execution.name)) return undefined
  const args = execution.arguments
  if (!isRecord(args) || args.run_in_background === true) return undefined
  const timeout = typeof args.timeoutMs === 'number' && Number.isFinite(args.timeoutMs) && args.timeoutMs > 0 ? args.timeoutMs : undefined
  if (timeout !== undefined && timeout <= FOREGROUND_SHELL_MAX_TIMEOUT_MS) return undefined
  const risk = timeout !== undefined
    ? `explicit timeoutMs ${timeout} exceeds the ${FOREGROUND_SHELL_MAX_TIMEOUT_MS} ms foreground limit`
    : foregroundCommandRisk(args.command)
  if (risk === undefined) return undefined
  return `DSH Enhancements blocked this foreground ${execution.name} call: ${risk}. `
    + 'A foreground call holds the turn and cannot yield to user steering. '
    + 'Re-run it with run_in_background: true, then wait with job_output(wait: true, timeout_ms: 30000). '
    + 'Keep still-useful jobs alive, bound retries, and switch mirror or source after a failure.'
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
  const head = '[Progress check-in — internal reminder; do not mention this reminder itself] '
  const ask = 'In your next ordinary assistant reply text (not hidden reasoning), briefly tell the user in their current language where things stand: what is done or learned, what you are doing or waiting for now, and any error, blocker, or change of plan. If you are starting a new major stage, add one short sentence on what you will do next. Do not narrate routine tool calls. Then continue the task.'
  if (reason === 'errors') {
    return head
      + `Your last ${state.errorStreak} tool results failed without a visible update. Before running another tool, tell the user what is failing, what you tried, and whether you are repeating the same attempt. `
      + 'Do not blindly retry: after a similar failure twice, change your approach or clearly report the blocker and what you need.'
  }
  const seconds = Math.max(1, Math.round(state.silentMs / 1000))
  return head
    + `About ${Math.round(seconds / 60)} minutes have passed since your last visible update. `
    + ask
    + ' If waiting on a long-running command, name it and give the expected wait.'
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

/**
 * One Host-owned reminder for every step that admits human user input: the
 * initial prompt, follow-ups, queued prompts and mid-task steering. It covers
 * all of them with one message per step instead of separate first/steer rules.
 */
export function createUserResponseReminder() {
  const text = '[User response required — internal; do not mention this reminder] '
    + 'Before calling any tool, first reply visibly in ordinary assistant text in the user’s language to each new human message above: acknowledge its specific request and what you understood, then briefly state the relevant plan or status — new, resumed or queued request: what you will do first; mid-task steering: what you were doing or waiting for, where it stands, and how your next action adapts. '
    + 'Several messages may share one reply. Then continue; do not reply only in hidden reasoning.'
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: Object.freeze([Object.freeze({ type: 'text', text })]),
    source: Object.freeze({ kind: USER_RESPONSE_REMINDER_KIND, form: 'notice', summary: 'Respond to user first' }),
  })
}

export async function apply(ctx) {
  await ctx.sessionProjections.register(jobDescriptionsProjection)
  // Deterministic pre-dispatch policy: a likely-blocking foreground shell call
  // never starts. It is not retried or rewritten; the model receives a short
  // corrective tool error and can rerun it through the interruptible job path.
  const removeForegroundShellGuard = ctx.tools.guard(execution => foregroundShellGuardReason(execution))
  // Progress belongs in the conversation itself: interim assistant text is a
  // normal durable reply that Chat keeps visible while the turn is running.
  // Subagents inherit plugin sections globally, so resolve empty text for
  // their own sessions: they neither report progress to the user nor need the
  // parent's steering/wait wording, saving these tokens on every subagent step.
  ctx.systemPrompt.section({
    name: 'dsh-enhancements:progress-narration',
    order: ctx.systemPrompt.getSectionOrder('TOOL_PWSH') + 2,
    text: context => context.session?.header?.origin === 'subagent' ? '' : ('Progress communication in chat (always in normal assistant reply text the user sees, not hidden reasoning alone): '
      + '1) Respond to EVERY human-authored user prompt first — before any tool call. This covers the initial request and every follow-up, correction, queued prompt or mid-task steering message. Give a brief visible acknowledgement of each specific message and what you understood, then state the relevant status or plan: starting/resuming, what you will do first; steering mid-task, what you were doing or waiting for, where it stands and how your next action adapts. Address several messages together if needed. Never start with a tool call before this response. '
      + '2) Major-stage opening — when entering a new major stage or switching phase (for example understand → implement → verify → deliver, a new subgoal, or a new strategy after a blocker), before its first tool call say in one short sentence what you will do next and why. Do not narrate every tool call or routine step inside a stage; the user-prompt response may also serve as the first stage opening. '
      + '3) Periodic status update — about every 5 minutes as a soft guide at natural checkpoints (not a fixed clock), write one or two sentences in the user’s language on where things stand: done or learned, doing or waiting for, errors or blockers, and plan changes. Skip quick tasks and unchanged status; if an update coincides with 1 or 2, combine them in one message. '
      + 'Follow internal progress check-ins the same visible way. If stuck retrying the same failure, say what is failing and change approach instead of silently repeating. Keep updates concise in the user’s language, continue work after them, and give the complete result at the end.'),
  })
  // Built-in job_output(wait:true) already returns early when a user steer is
  // inserted into the next-step inbox, without cancelling the background job.
  // Foreground shell waits do not have that release path, so keep long work
  // on the interruptible route and explain how to treat an early yield.
  ctx.systemPrompt.section({
    name: 'dsh-enhancements:interruptible-waits',
    order: ctx.systemPrompt.getSectionOrder('TOOL_PWSH') + 1,
    text: context => context.session?.header?.origin === 'subagent' ? '' : ('Waiting: for long scripts, builds, tests, or other long-running work, start with run_in_background: true and wait using job_output(wait: true, timeout_ms: 30000). '
      + 'Avoid long sleeps or blocking polls in foreground pwsh/bash, which cannot yield to steering. '
      + 'A job_output wait returns early with "[status: running, user steered]" when the user steers; the background job is NOT cancelled. Keep still-useful jobs alive and collect their output later with job_output instead of restarting them.'),
  })

  // Every step that admits human-authored input gets one generic, short
  // context reminder. It covers initial prompts and queued turns as well as
  // steering, and attaching it at the step boundary means queued messages
  // never receive a stale reminder while an earlier turn is still running.
  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (decision?.kind !== 'enter' || !Array.isArray(decision.messages)) return decision
    if (payload.agent?.session?.header?.origin === 'subagent') return decision
    const hasHumanPrompt = decision.messages.some(message => message?.source?.kind === 'user')
    const alreadyReminded = decision.messages.some(message => message?.source?.kind === USER_RESPONSE_REMINDER_KIND)
    if (!hasHumanPrompt || alreadyReminded) return decision
    return { ...decision, messages: [...decision.messages, createUserResponseReminder()] }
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
    removeForegroundShellGuard?.()
  }, 'dsh-enhancements: progress check-in timer')
}
