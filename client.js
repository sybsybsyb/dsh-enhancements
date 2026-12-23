/**
 * Browser half of the local DSH enhancements.
 *
 * Replaces the built-in background-jobs activity (disabled by the bundle
 * patch) with the same session-panel integration, but derives each row's
 * primary text from the Host's `jobDescriptions` projection. The original
 * command stays visible in the hover card and expanded output panel.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-enhancements',
  factory(require) {
    const React = require('react')
    const { createElement: h, Fragment, useCallback, useEffect, useMemo, useRef, useState } = React

    const NS = 'job'
    const PROJECTION_KEY = 'jobDescriptions'
    const NO_ROWS = []
    const NO_JOBS = Object.freeze({})

    const zh = {
      'list.aria': '后台任务',
      'hover.title.bash': 'Bash 任务',
      'hover.title.pwsh': 'PowerShell 任务',
      'hover.title.other': '{kind} 任务',
      'status.running': '运行中',
      'status.stopping': '正在停止',
      'status.completed': '已完成',
      'status.killed': '已取消',
      'status.failed': '已失败',
      'output.gap': '……较早的输出已丢弃……',
      'output.error': '实时输出流中断：{error}',
      'terminal.signal': '信号 {signal}',
      'terminal.exitCode': '退出码 {code}',
      'terminal.noExitCode': '未正常退出',
      'terminal.commandLine': '命令第 {n} 行',
      'terminal.running': '运行中',
      'terminal.failed': '已失败',
      'terminal.done': '已完成',
      'terminal.copy': '复制命令',
      'terminal.copied': '已复制',
      'terminal.noOutput': '（暂无输出）',
      'terminal.collapse': '收起',
      'terminal.collapseAria': '收起输出',
      'terminal.expand': '展开其余 {n} 行',
      'terminal.expandAria': '展开被折叠的 {n} 行输出',
    }
    const en = {
      'list.aria': 'Background tasks',
      'hover.title.bash': 'Bash task',
      'hover.title.pwsh': 'PowerShell task',
      'hover.title.other': '{kind} task',
      'status.running': 'running',
      'status.stopping': 'stopping',
      'status.completed': 'completed',
      'status.killed': 'cancelled',
      'status.failed': 'failed',
      'output.gap': '… earlier output dropped …',
      'output.error': 'live output stream interrupted: {error}',
      'terminal.signal': 'signal {signal}',
      'terminal.exitCode': 'exit {code}',
      'terminal.noExitCode': 'no exit code',
      'terminal.commandLine': 'Command line {n}',
      'terminal.running': 'running',
      'terminal.failed': 'failed',
      'terminal.done': 'done',
      'terminal.copy': 'Copy command',
      'terminal.copied': 'Copied',
      'terminal.noOutput': '(no output yet)',
      'terminal.collapse': 'Collapse',
      'terminal.collapseAria': 'Collapse output',
      'terminal.expand': 'Show {n} more lines',
      'terminal.expandAria': 'Expand {n} collapsed output lines',
    }
    const ja = {
      'list.aria': 'バックグラウンドタスク',
      'hover.title.bash': 'Bash タスク',
      'hover.title.pwsh': 'PowerShell タスク',
      'hover.title.other': '{kind} タスク',
      'status.running': '実行中',
      'status.stopping': '停止中',
      'status.completed': '完了',
      'status.killed': 'キャンセル済み',
      'status.failed': '失敗',
      'output.gap': '…以前の出力は破棄されました…',
      'output.error': 'ライブ出力ストリームが中断されました: {error}',
      'terminal.signal': 'シグナル {signal}',
      'terminal.exitCode': '終了コード {code}',
      'terminal.noExitCode': '終了コードなし',
      'terminal.commandLine': 'コマンドライン {n}',
      'terminal.running': '実行中',
      'terminal.failed': '失敗',
      'terminal.done': '完了',
      'terminal.copy': 'コマンドをコピー',
      'terminal.copied': 'コピーしました',
      'terminal.noOutput': '（出力なし）',
      'terminal.collapse': '折りたたむ',
      'terminal.collapseAria': '出力を折りたたむ',
      'terminal.expand': '残り {n} 行を表示',
      'terminal.expandAria': '折りたたまれた出力 {n} 行を展開',
    }
    const es = {
      'list.aria': 'Tareas en segundo plano',
      'hover.title.bash': 'Tarea Bash',
      'hover.title.pwsh': 'Tarea PowerShell',
      'hover.title.other': 'Tarea {kind}',
      'status.running': 'corriendo',
      'status.stopping': 'parando',
      'status.completed': 'completada',
      'status.killed': 'cancelada',
      'status.failed': 'falló',
      'output.gap': '… se descartó la salida anterior …',
      'output.error': 'transmisión de salida en vivo interrumpida: {error}',
      'terminal.signal': 'señal {signal}',
      'terminal.exitCode': 'salida {code}',
      'terminal.noExitCode': 'sin código de salida',
      'terminal.commandLine': 'Línea de comando {n}',
      'terminal.running': 'corriendo',
      'terminal.failed': 'falló',
      'terminal.done': 'hecho',
      'terminal.copy': 'Copiar comando',
      'terminal.copied': 'Copiado',
      'terminal.noOutput': '(sin salida aún)',
      'terminal.collapse': 'Contraer',
      'terminal.collapseAria': 'Contraer salida',
      'terminal.expand': 'Mostrar {n} líneas más',
      'terminal.expandAria': 'Expandir {n} líneas de salida contraídas',
    }
    const fr = {
      'list.aria': 'Tâches en arrière-plan',
      'hover.title.bash': 'Tâche Bash',
      'hover.title.pwsh': 'Tâche PowerShell',
      'hover.title.other': 'Tâche {kind}',
      'status.running': 'en cours',
      'status.stopping': 'arrêt',
      'status.completed': 'terminée',
      'status.killed': 'annulée',
      'status.failed': 'échouée',
      'output.gap': '… la sortie précédente a été supprimée …',
      'output.error': 'flux de sortie en direct interrompu : {error}',
      'terminal.signal': 'signal {signal}',
      'terminal.exitCode': 'sortie {code}',
      'terminal.noExitCode': 'pas de code de sortie',
      'terminal.commandLine': 'Ligne de commande {n}',
      'terminal.running': 'en cours',
      'terminal.failed': 'échouée',
      'terminal.done': 'terminée',
      'terminal.copy': 'Copier la commande',
      'terminal.copied': 'Copié',
      'terminal.noOutput': '(pas encore de sortie)',
      'terminal.collapse': 'Réduire',
      'terminal.collapseAria': 'Réduire la sortie',
      'terminal.expand': 'Afficher {n} lignes de plus',
      'terminal.expandAria': 'Développer {n} lignes de sortie réduites',
    }
    const de = {
      'list.aria': 'Hintergrundaufgaben',
      'hover.title.bash': 'Bash-Aufgabe',
      'hover.title.pwsh': 'PowerShell-Aufgabe',
      'hover.title.other': '{kind}-Aufgabe',
      'status.running': 'läuft',
      'status.stopping': 'wird angehalten',
      'status.completed': 'abgeschlossen',
      'status.killed': 'abgebrochen',
      'status.failed': 'fehlgeschlagen',
      'output.gap': '… frühere Ausgabe wurde verworfen …',
      'output.error': 'Live-Ausgabestream unterbrochen: {error}',
      'terminal.signal': 'Signal {signal}',
      'terminal.exitCode': 'Exit-Code {code}',
      'terminal.noExitCode': 'kein Exit-Code',
      'terminal.commandLine': 'Befehlszeile {n}',
      'terminal.running': 'läuft',
      'terminal.failed': 'fehlgeschlagen',
      'terminal.done': 'abgeschlossen',
      'terminal.copy': 'Befehl kopieren',
      'terminal.copied': 'Kopiert',
      'terminal.noOutput': '(noch keine Ausgabe)',
      'terminal.collapse': 'Einklappen',
      'terminal.collapseAria': 'Ausgabe einklappen',
      'terminal.expand': '{n} weitere Zeilen anzeigen',
      'terminal.expandAria': '{n} eingeklappte Ausgabezeilen erweitern',
    }
    const ru = {
      'list.aria': 'Фоновые задачи',
      'hover.title.bash': 'Задача Bash',
      'hover.title.pwsh': 'Задача PowerShell',
      'hover.title.other': 'Задача {kind}',
      'status.running': 'выполняется',
      'status.stopping': 'останавливается',
      'status.completed': 'завершено',
      'status.killed': 'отменено',
      'status.failed': 'ошибка',
      'output.gap': '… более ранний вывод потерян …',
      'output.error': 'поток живого вывода прерван: {error}',
      'terminal.signal': 'сигнал {signal}',
      'terminal.exitCode': 'код выхода {code}',
      'terminal.noExitCode': 'нет кода выхода',
      'terminal.commandLine': 'Командная строка {n}',
      'terminal.running': 'выполняется',
      'terminal.failed': 'ошибка',
      'terminal.done': 'готово',
      'terminal.copy': 'Копировать команду',
      'terminal.copied': 'Скопировано',
      'terminal.noOutput': '(пока нет вывода)',
      'terminal.collapse': 'Свернуть',
      'terminal.collapseAria': 'Свернуть вывод',
      'terminal.expand': 'Показать ещё {n} строк',
      'terminal.expandAria': 'Развернуть {n} свёрнутых строк вывода',
    }
    const pt = {
      'list.aria': 'Tarefas em segundo plano',
      'hover.title.bash': 'Tarefa Bash',
      'hover.title.pwsh': 'Tarefa PowerShell',
      'hover.title.other': 'Tarefa {kind}',
      'status.running': 'executando',
      'status.stopping': 'parando',
      'status.completed': 'concluída',
      'status.killed': 'cancelada',
      'status.failed': 'falhou',
      'output.gap': '… a saída anterior foi descartada …',
      'output.error': 'fluxo de saída ao vivo interrompido: {error}',
      'terminal.signal': 'sinal {signal}',
      'terminal.exitCode': 'código de saída {code}',
      'terminal.noExitCode': 'sem código de saída',
      'terminal.commandLine': 'Linha de comando {n}',
      'terminal.running': 'executando',
      'terminal.failed': 'falhou',
      'terminal.done': 'concluída',
      'terminal.copy': 'Copiar comando',
      'terminal.copied': 'Copiado',
      'terminal.noOutput': '(ainda sem saída)',
      'terminal.collapse': 'Recolher',
      'terminal.collapseAria': 'Recolher saída',
      'terminal.expand': 'Mostrar mais {n} linhas',
      'terminal.expandAria': 'Expandir {n} linhas de saída recolhidas',
    }

    // Only theme tokens are used; no literal colors are defined here.
    const CSS = `
.dsh-jobx-hoverCommand {
  display: -webkit-box;
  overflow: hidden;
  color: var(--dsw-alias-label-secondary);
  font: var(--dsw-font-markdown-code-block-small);
  line-height: 16px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
  line-clamp: 4;
}
.dsh-jobx-panel {
  margin: 0 6px 6px;
}
.dsh-jobx-terminal {
  margin: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-markdown-code-block);
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg);
  font: var(--dsw-font-markdown-code-block-small);
  line-height: 18px;
}
.dsh-jobx-terminalHeader {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  max-height: 150px;
  padding: 9px 12px;
  overflow-y: auto;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2);
}
.dsh-jobx-command {
  flex: 1;
  min-width: 0;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: text;
}
.dsh-jobx-copy {
  flex: none;
  position: sticky;
  top: 0;
  padding: 0;
  border: 0;
  background-color: var(--dsw-alias-markdown-code-block);
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
  font: var(--dsw-font-xs-13);
  line-height: 18px;
}
.dsh-jobx-copyField {
  position: fixed;
  top: 0;
  left: -9999px;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}
@media (hover: hover) {
  .dsh-jobx-copy:hover {
    color: var(--dsw-alias-label-primary);
  }
}
.dsh-jobx-output {
  margin: 0;
  max-height: 288px;
  padding: 12px;
  overflow: auto;
  color: var(--dsw-alias-label-primary);
  background: transparent;
  font: inherit;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  tab-size: 4;
  user-select: text;
}
.dsh-jobx-output.dsh-jobx-empty {
  color: var(--dsw-alias-label-tertiary);
}
.dsh-jobx-output::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  background-clip: padding-box;
  border-radius: var(--dsw-radius-sm);
}
.dsh-jobx-notice {
  margin: 0 8px 6px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  line-height: 16px;
}
.dsh-jobx-notice.dsh-jobx-error {
  color: var(--dsw-alias-state-error-primary);
}
`

    const ACTIVITY_STATUS = {
      running: 'running',
      stopping: 'running',
      completed: 'done',
      killed: 'canceled',
      failed: 'failed',
    }

    function activityStatusOf(job) {
      if (job.status === 'completed' && job.exitCode !== undefined && job.exitCode !== 0) return 'failed'
      return ACTIVITY_STATUS[job.status]
    }

    function statusLabel(status, t) {
      return t(`status.${status}`)
    }

    function stateLabelOf(job, t) {
      if (job.progress !== undefined) return job.progress
      if (job.detail !== undefined) return job.detail
      if (job.status === 'completed' && job.exitCode !== undefined && job.exitCode !== 0) {
        return t('terminal.exitCode', { code: job.exitCode })
      }
      return statusLabel(job.status, t)
    }

    function jobTitleOf(kind, t) {
      if (kind === 'bash') return t('hover.title.bash')
      if (kind === 'pwsh') return t('hover.title.pwsh')
      return t('hover.title.other', { kind })
    }

    function isLive(job) {
      return job.status === 'running' || job.status === 'stopping'
    }

    function isObservable(job) {
      return isLive(job) || job.output.total > 0
    }

    function truncateJobCommand(command) {
      return command.length <= 200 ? command : `${command.slice(0, 200)}…`
    }

    function stripTerminalEscapes(text) {
      // Drop common CSI/OSC control sequences so colored output stays readable as plain text.
      return text
        .replace(/\u001B\][^\u0007]*(?:\u0007|\u001B\\)/g, '')
        .replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, '')
    }

    /** Replay plain carriage-return and backspace edits within each output line. */
    function normalizeTerminalOutput(text) {
      return stripTerminalEscapes(text).replace(/\r\n/g, '\n').split('\n').map(line => {
        if (!line.includes('\r') && !line.includes('\b')) return line
        const cells = []
        let cursor = 0
        for (const character of line) {
          if (character === '\r') cursor = 0
          else if (character === '\b') cursor = Math.max(0, cursor - 1)
          else {
            cells[cursor] = character
            cursor += 1
          }
        }
        return Array.from(cells, cell => cell ?? '').join('')
      }).join('\n')
    }

    /** Copy text with the async Clipboard API, falling back to a field rendered by the caller. */
    async function writeClipboardText(text, fallback) {
      try {
        if (navigator.clipboard?.writeText !== undefined) {
          await navigator.clipboard.writeText(text)
          return true
        }
      } catch {
        // Permission or focus failures fall through to the legacy path.
      }
      try {
        return fallback()
      } catch {
        return false
      }
    }

    /** Project one Session's jobs into activity rows with description-first labels. */
    function jobActivities(rows, jobsById, options) {
      const { mayKill, stopHandler, t } = options
      return rows.map(job => {
        const live = isLive(job)
        const rawDescription = jobsById[String(job.id)]
        const description = typeof rawDescription === 'string' ? rawDescription.trim() : undefined
        const stateLabel = stateLabelOf(job, t)
        const durationMs = live ? undefined : Math.max(0, (job.finishedAt ?? job.startedAt) - job.startedAt)
        const details = {
          title: jobTitleOf(job.kind, t),
          statusText: stateLabel,
          usage: durationMs === undefined ? undefined : { durationMs },
        }
        if (description !== undefined && description.length > 0) details.description = [description]
        return {
          id: String(job.id),
          status: activityStatusOf(job),
          text: description !== undefined && description.length > 0 ? description : job.label,
          time: live ? job.startedAt : (job.finishedAt ?? job.startedAt),
          weight: live ? undefined : 0,
          action: isObservable(job) ? { kind: 'expand' } : undefined,
          onStop: job.status === 'running' && mayKill ? stopHandler(job.id) : undefined,
          details,
        }
      })
    }

    /** Section icon in the Session header/toggle. Drawn from currentColor only. */
    function JobsActivityIcon() {
      return h('svg', {
        width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true, style: { display: 'block' },
      },
      h('rect', { x: 2, y: 3, width: 12, height: 9, rx: 2 }),
      h('path', { d: 'M4.4 6.1 6.4 7.6 4.4 9.1' }),
      h('path', { d: 'M7.9 9.2h3.3' }))
    }

    /** Hover-card body: the original command in monospace. */
    function JobHoverCommand({ sessionId, itemId, useJobs }) {
      const job = useJobs(state => state.rows[sessionId]?.find(candidate => String(candidate.id) === itemId))
      if (job === undefined) return null
      return h(Fragment, null,
        h('style', { key: 'dsh-jobx-style' }, CSS),
        h('code', { className: 'dsh-jobx-hoverCommand', 'data-job-hover-command': '' }, truncateJobCommand(job.label)))
    }

    /** Expanded output panel: original command, copy control, notices, and live output. */
    function JobOutputPanel({ sessionId, itemId, useJobs, observe, t }) {
      const job = useJobs(state => state.rows[sessionId]?.find(candidate => String(candidate.id) === itemId))
      const view = useJobs(state => state.observed[itemId])
      const [copied, setCopied] = useState(false)
      const timerRef = useRef(undefined)
      const copyFieldRef = useRef(null)
      const observableJobId = job !== undefined && isObservable(job) ? job.id : undefined

      useEffect(() => {
        if (observableJobId === undefined) return
        return observe(sessionId, observableJobId)
      }, [sessionId, observableJobId, observe])

      useEffect(() => () => {
        if (timerRef.current !== undefined) clearTimeout(timerRef.current)
      }, [])

      const fallbackCopy = useCallback(() => {
        const field = copyFieldRef.current
        if (field === null) return false
        field.focus()
        field.select()
        const succeeded = document.execCommand('copy')
        field.blur()
        return succeeded
      }, [])

      const copyCommand = useCallback(() => {
        if (job === undefined) return
        void writeClipboardText(job.label, fallbackCopy).then((succeeded) => {
          if (!succeeded) return
          setCopied(true)
          if (timerRef.current !== undefined) clearTimeout(timerRef.current)
          timerRef.current = setTimeout(() => setCopied(false), 1600)
        })
      }, [job, fallbackCopy])

      if (job === undefined || view === undefined) return null
      const text = normalizeTerminalOutput(view.text)
      const hasOutput = text.length > 0
      return h(Fragment, null,
        h('style', { key: 'dsh-jobx-style' }, CSS),
        h('div', { className: 'dsh-jobx-panel', 'data-job-output-panel': itemId },
          h('textarea', {
            ref: copyFieldRef, className: 'dsh-jobx-copyField', value: job.label,
            readOnly: true, tabIndex: -1, 'aria-hidden': true,
          }),
          view.gapBefore && h('div', { className: 'dsh-jobx-notice' }, t('output.gap')),
          view.error !== undefined && h('div', { className: 'dsh-jobx-notice dsh-jobx-error' }, t('output.error', { error: view.error })),
          h('div', { className: 'dsh-jobx-terminal', 'data-jobx-terminal': '' },
            h('div', { className: 'dsh-jobx-terminalHeader' },
              h('code', { className: 'dsh-jobx-command', 'data-jobx-command': '' }, job.label),
              h('button', {
                type: 'button', className: 'dsh-jobx-copy', 'data-jobx-copy': '',
                onClick: copyCommand, 'aria-label': copied ? t('terminal.copied') : t('terminal.copy'),
                'aria-live': 'polite',
              }, copied ? t('terminal.copied') : t('terminal.copy'))),
            h('pre', {
              className: `dsh-jobx-output${hasOutput ? '' : ' dsh-jobx-empty'}`,
              'data-jobx-output': '',
            }, hasOutput ? text : t('terminal.noOutput')))))
    }

    return {
      inject: ['jobs', 'slots', 'locale', 'sessions'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'dsh-enhancements: dictionaries')
        const t = ctx.locale.bind(NS)
        const jobs = ctx.jobs
        const sessions = ctx.sessions
        ctx.inject(['sessionPanelActivities', 'uiSession'], scope => {
          const uiSession = scope.uiSession
          scope.effect(() => scope.sessionPanelActivities.register({
            id: 'background-jobs',
            // After change requests (100), subagents (200), sidechat (220), and shared tasks (250).
            order: 300,
            title: () => t('list.aria'),
            observe: sessionId => {
              const key = String(sessionId)
              let cachedRows
              let cachedJobsById
              let cachedRevision = -1
              let cachedMayKill
              let cached = []
              let mayKill = false
              const stopHandlers = new Map()
              const stopHandler = jobId => {
                const idKey = String(jobId)
                let handler = stopHandlers.get(idKey)
                if (handler === undefined) {
                  handler = async () => (await jobs.kill(sessionId, jobId)).ok
                  stopHandlers.set(idKey, handler)
                }
                return handler
              }
              const readJobsById = () => {
                const binding = sessions.binding(sessionId)
                const snapshot = binding?.session.projections.faceOf(PROJECTION_KEY).getSnapshot()
                return snapshot?.jobs ?? NO_JOBS
              }
              return {
                getSnapshot: () => {
                  const rows = jobs.state.getSnapshot().rows[key] ?? NO_ROWS
                  const jobsById = readJobsById()
                  const revision = ctx.locale.getSnapshot().revision
                  if (rows !== cachedRows || jobsById !== cachedJobsById || revision !== cachedRevision || mayKill !== cachedMayKill) {
                    cachedRows = rows
                    cachedJobsById = jobsById
                    cachedRevision = revision
                    cachedMayKill = mayKill
                    cached = jobActivities(rows, jobsById, { mayKill, stopHandler, t })
                  }
                  return cached
                },
                subscribe: listener => {
                  let initializing = true
                  let active = true
                  let attachedFace
                  let detachFace = () => {}
                  mayKill = false
                  const attachProjection = () => {
                    const binding = sessions.binding(sessionId)
                    const face = binding?.session.projections.faceOf(PROJECTION_KEY)
                    if (face === attachedFace) return false
                    detachFace()
                    attachedFace = face
                    detachFace = face === undefined ? () => {} : face.subscribe(listener)
                    return true
                  }
                  const offs = [
                    jobs.state.subscribe(listener),
                    ctx.locale.subscribe(listener),
                    jobs.watchRows(sessionId),
                    sessions.list.subscribe(() => {
                      const changed = attachProjection()
                      if (changed && !initializing && active) listener()
                    }),
                    () => {
                      detachFace()
                      attachedFace = undefined
                    },
                    uiSession.whenAccess(sessionId, 'job/kill', () => {
                      mayKill = true
                      if (!initializing && active) listener()
                      return () => {
                        mayKill = false
                        if (!initializing && active) listener()
                      }
                    }),
                  ]
                  attachProjection()
                  initializing = false
                  return () => {
                    active = false
                    for (const off of offs) off()
                  }
                },
              }
            },
          }), 'dsh-enhancements: activity')
        })

        ctx.slots.inject(
          'conversation.session.panel.activity.icon',
          () => ctx.slots.register({
            name: 'conversation.session.panel.activity.icon',
            key: 'background-jobs',
          }, JobsActivityIcon),
        )
        ctx.slots.inject(
          'conversation.session.panel.activity.item.details',
          () => ctx.slots.register({
            name: 'conversation.session.panel.activity.item.details',
            key: 'background-jobs',
            inject: () => ({ hooks: { jobs: ctx.jobs.state } }),
          }, JobHoverCommand),
        )
        ctx.slots.inject(
          'conversation.session.panel.activity.item.content',
          () => ctx.slots.register({
            name: 'conversation.session.panel.activity.item.content',
            key: 'background-jobs',
            locale: NS,
            inject: () => ({
              hooks: { jobs: ctx.jobs.state },
              observe: (sessionId, id) => ctx.jobs.observe(sessionId, id),
            }),
          }, JobOutputPanel),
        )
      },
    }
  },
})
