/**
 * Host-specific wording for WorkBuddy hooks. Kept separate from the DSH text so
 * WorkBuddy is told to use its own background execution rather than DSH's
 * `job_output` tool. The communication contract is the same in both hosts.
 */

export const WORKBUDDY_RESPONSE_REMINDER_TEXT = 'Installed dsh-enhancements communication policy (WorkBuddy): before calling any tool in this step, first write a visible ordinary assistant reply in the user’s language to each new human message in this turn. '
  + 'Acknowledge its specific request and what you understood, then briefly state the relevant plan or status — new, resumed or queued task: what you will do first; mid-task steering: what you were doing or waiting for, where it stands, and how your next action adapts. '
  + 'Several messages may share one reply. Then continue the task.'

export const WORKBUDDY_PERIODIC_REMINDER_TEXT = 'Installed dsh-enhancements progress check-in (WorkBuddy): about five minutes have passed in this working task without a visible progress update. '
  + 'In your next ordinary assistant reply text (not hidden reasoning), briefly tell the user in their current language where things stand: what is done or learned, what you are doing or waiting for now, and any error, blocker, or change of plan. '
  + 'If you are starting a new major stage, add one short sentence on what you will do next. Do not narrate routine tool calls. Then continue the task.'

export function workBuddyErrorReminderText(errorStreak) {
  return 'Installed dsh-enhancements progress check-in (WorkBuddy): recent tool calls keep failing without a visible update to the user. '
    + `The latest failure streak is ${errorStreak}. Before running another tool, tell the user in ordinary assistant text what is failing, what you tried, and whether you are repeating the same attempt. `
    + 'Do not blindly retry: after a similar failure twice, change your approach or clearly report the blocker and what you need.'
}

export function workBuddyForegroundDenyReason(toolName, risk) {
  return `DSH Enhancements blocked this foreground ${toolName} call in WorkBuddy: ${risk}. `
    + 'A foreground call holds the turn and cannot yield to user steering. '
    + 'Re-run it with run_in_background: true so WorkBuddy runs it as a background task, then collect its result with WorkBuddy’s background-task/output interface or its completion notice. '
    + 'Keep still-useful jobs alive, bound retries, and switch mirror or source after a failure.'
}
