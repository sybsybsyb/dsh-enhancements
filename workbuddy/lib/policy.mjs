/**
 * Shared foreground-shell risk policy for both hosts:
 * - DSH calls this from `ctx.tools.guard()` in the root bundle.
 * - WorkBuddy calls it from the `PreToolUse` hook in `workbuddy/hooks/`.
 *
 * The policy is pure, dependency-free and deliberately conservative. It never
 * rewrites or starts a command: it only identifies calls that should run in a
 * background job instead of blocking the foreground turn.
 */

/** Foreground shell calls above this explicit timeout are denied before dispatch. */
export const FOREGROUND_SHELL_MAX_TIMEOUT_MS = 30_000

const DSH_SHELL_TOOLS = new Set(['pwsh', 'bash'])
const WORKBUDDY_SHELL_TOOLS = new Set(['bash', 'powershell', 'pwsh', 'shell', 'terminal', 'execute_command', 'run_command'])

export function isDshShellTool(name) {
  return typeof name === 'string' && DSH_SHELL_TOOLS.has(name)
}

export function isWorkBuddyShellTool(name) {
  return typeof name === 'string' && WORKBUDDY_SHELL_TOOLS.has(name.toLowerCase())
}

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

/** Read the first recognized positive finite timeout without guessing string units. */
export function foregroundTimeout(args, timeoutKeys = ['timeoutMs']) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return undefined
  for (const key of timeoutKeys) {
    const value = args[key]
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return { key, value }
  }
  return undefined
}

export function foregroundBackgroundRequested(args, backgroundKeys = ['run_in_background']) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return false
  return backgroundKeys.some(key => args[key] === true)
}

/**
 * Return why a shell invocation is too risky for a foreground call, or undefined
 * to allow it. The caller supplies host-specific tool matching and output text.
 */
export function foregroundShellRisk(args, { timeoutKeys = ['timeoutMs'], backgroundKeys = ['run_in_background'] } = {}) {
  if (foregroundBackgroundRequested(args, backgroundKeys)) return undefined
  const timeout = foregroundTimeout(args, timeoutKeys)
  if (timeout !== undefined) {
    if (timeout.value <= FOREGROUND_SHELL_MAX_TIMEOUT_MS) return undefined
    return `explicit ${timeout.key} ${timeout.value} exceeds the ${FOREGROUND_SHELL_MAX_TIMEOUT_MS} ms foreground limit`
  }
  return foregroundCommandRisk(args?.command)
}
