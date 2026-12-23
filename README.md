# DSH Enhancements

一个零依赖的双宿主插件仓库：同一套沟通规范与前台安全策略，既可作为 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）bundle 安装，也可作为 WorkBuddy 原生插件市场安装。把长时间工作的体验补完整：

- **每一条用户提示词都先回应，并有 Host 提醒**：不只是对话第一条。首个请求、后续追问或纠正、排队消息轮到执行时、工作中插话，都要在调用工具前先给出一条普通助手消息：确认你具体要求了什么、自己理解到什么，并简要说明当前计划/状态。Host 在每个引入人类用户输入的模型步骤附带同一条简短的私有提醒，不再只为插话提醒。
- **大阶段开始时说明下一步**：进入新的大阶段或切换阶段（如排查 → 实现 → 测试 → 发布）时，先用一句普通助手消息说明接下来要做什么、为什么；不要求每次工具调用或同一阶段内的常规小步骤都汇报。
- **约 5 分钟状态更新**：大约每 5 分钟用一条普通助手消息汇报当前状况——现在做到哪、已完成或查明了什么、正在做什么或等什么、遇到什么错误或阻塞。时间是软参考，不按固定时钟催报；若大阶段开始恰好与状态更新同时发生，一条消息兼顾两件事。
- **只对主会话生效**：进展沟通、插话回应和等待提示都不注入子智能体会话，避免在每个子智能体步骤重复支付这些提示与汇报的 token。
- **自动软提醒**：Host 在约 4.5–5.5 分钟没有看到普通助手文本时，于下一个步骤边界投递一次进度检查；间隔每轮随机，不会每几次工具调用就催促。仅当明显卡在重试循环（连续 5 个失败工具结果、距上次提醒至少 3 分钟）时才更早提醒。
- **高风险前台 shell 预检**：在 `pwsh`/`bash` 进程启动前，用 DSH 原生单调 guard 拦截明显会长时间阻塞的前台调用（如显式超时超过 30 秒、网络下载/远程 git/安装/测试构建、长 Sleep 或循环等待），直接返回纠正信息要求改用后台任务。正常调用不受影响。
- **工作时不排队**：把 DSH 的 `ui-conversation.busyEnter` 设为 `steer`。运行中直接按 Enter 是**插话引导**，Ctrl+Enter 仍是排队；提示模型用后台任务 + `job_output(wait: true, timeout_ms: 30000)` 等待，等待遇到用户插话会提前让出，后台任务继续运行而不被取消。
- **后台任务一句话说明**：用模型启动 `pwsh`/`bash` 时填写的 `description` 替代任务行里的大段命令行；悬停和展开仍保留原命令与实时输出。

> 界面里没有独立的悬浮进度窗。阶段进展就是模型发出的普通聊天消息。

## 安装到 WorkBuddy（原生插件市场）

仓库根目录同时是 WorkBuddy 的插件市场根：`.codebuddy-plugin/marketplace.json` 暴露原生插件 `dsh-enhancements-workbuddy`，源码位于 `workbuddy/`。WorkBuddy 桌面端基于 CodeBuddy 内核，支持 `.codebuddy-plugin/plugin.json`、`rules/` 与 `hooks/hooks.json`；本仓库按这一公开的原生格式适配，不需要 DSH 运行时。

**要求与前提：**

- WorkBuddy 桌面版/WorkBuddy Code，能打开插件市场并加载插件级命令 hooks（社区项目在 WorkBuddy 5.3.13 等版本验证过 hooks；不同版本菜单名称可能略有不同）。
- `node` 在 WorkBuddy 进程的 `PATH` 中，Node.js ≥ 18；hooks 是零第三方依赖的 `.mjs` 脚本。
- 确认启动 WorkBuddy 的环境中 `CODEBUDDY_DISABLE_EXTENDED_PLUGIN_HOOKS` 不为 `1`，否则宿主会禁用扩展插件 hooks。
- 不需要、也不应该手动复制文件到 WorkBuddy 的插件缓存；安装记录和 `${CODEBUDDY_PLUGIN_ROOT}` / `${CODEBUDDY_PLUGIN_DATA}` 由宿主管理。

**在 WorkBuddy 中安装：**

1. 打开 **专家 / 技能 / 连接器 → 技能 → 插件市场**（英文界面通常是 **Experts · Skills · Connectors → Skills → Plugin Marketplace**）。
2. 添加市场源：`sybsybsyb/dsh-enhancements`，也可以填 Git URL `https://github.com/sybsybsyb/dsh-enhancements`（WorkBuddy 接受 `owner/repo`、Git URL 或 ZIP URL；优先用远程源而不是本地目录，部分 WorkBuddy 版本本地目录重启后不持久）。
3. 在 `dsh-enhancements` 市场安装并启用 **DSH Enhancements for WorkBuddy**（包标识 `dsh-enhancements-workbuddy`）。
4. 完全退出并重新打开 WorkBuddy，或至少新建一个会话，使新插件规则和 hooks 进入新一轮会话。

在允许 Agent 调用自身插件管理能力的 WorkBuddy 版本中，也可以直接对它说：

```text
把 GitHub 仓库 sybsybsyb/dsh-enhancements 添加为插件市场，安装并启用 dsh-enhancements-workbuddy；完成后新开一个会话验证。
```

如果 WorkBuddy 要求确认市场来源、插件权限或重启，按它自己的审批流程完成；本插件不会修改 WorkBuddy 内部配置或缓存。

### WorkBuddy 版实际实现

| 能力 | WorkBuddy 原生实现 | 与 DSH 版的差别 |
|---|---|---|
| 大阶段开场、约 5 分钟状态更新、每条用户提示先回应的基础规范 | `workbuddy/rules/progress-and-safety.md`，由 WorkBuddy 作为插件常驻规则注入 | 无需 DSH 系统提示段；静态规则在主会话/子智能体间的传播范围最终由 WorkBuddy 宿主决定 |
| 每一条用户提示都先回应 | `UserPromptSubmit` 命令钩子向当前请求追加 `hookSpecificOutput.additionalContext`，内容为统一的可见回应提醒；跳过 `is_internal_continuation: true` 和带有 `agent_id` 的子智能体事件 | 依赖 WorkBuddy 在交互式提交时发出该事件；公开契约指出某些无头路径可能不触发 `UserPromptSubmit`，此时仍有常驻规则但没有 Host 提醒 |
| 约 4.5–5.5 分钟无可见文本时进展兜底 | `PostToolUse` 钩子在每个工具结果边界运行；状态按会话保存在 `${CODEBUDDY_PLUGIN_DATA}/state/`（缺失时退回系统临时目录），增量读取 transcript 中新增的可见助手文本重置计时；到期向工具结果追加一条简短 `additionalContext` | 只在**工具结果边界**检查，不能在模型长时间流式生成且没有工具结果的中途强行插话；不调用任何额外模型，也没有网络请求 |
| 连续 5 个失败工具结果时提醒停止盲目重试 | 同一 `PostToolUse` 钩子根据 `tool_response.isError`/`is_error` 维护失败计数；达到 5 次且距上次提醒 ≥3 分钟时追加失败进展提醒，成功结果清零 | 错误字段按 WorkBuddy/CodeBuddy 的 Claude 兼容 hook 契约读取；若某工具用非标准形态报告错误，可能只能依赖周期检查 |
| 高风险前台 shell 启动前拦截 | `PreToolUse` 匹配 `Bash|PowerShell|pwsh|bash|Shell|Terminal|execute_command|run_command`；对 `timeoutMs`/`timeout_ms`/`timeout` 超过 30 秒或有网络、下载安装、测试构建、长 Sleep、循环等待特征的前台调用返回 `permissionDecision: "deny"`；`run_in_background: true` 一律放行，显式 ≤30 秒的有界超时放行 | 与 DSH 共用 `workbuddy/lib/policy.mjs` 同一套风险分类；`timeout` 系列按 Claude/CodeBuddy 兼容工具的毫秒语义处理。拒绝原因只指向 WorkBuddy 自己的后台执行/任务输出，不引用 DSH 的 `job_output` |
| 自动提醒不打扰子智能体 | `UserPromptSubmit`/`PostToolUse` 对带 `agent_id` 的事件跳过；进度状态不为子智能体创建 | `PreToolUse` 执行安全 guard 与 DSH 版一样对所有 shell 调用方生效，包括子智能体；常驻 `rules/` 是否进入子智能体上下文由 WorkBuddy 决定 |
| 悬浮进度窗 / busyEnter / 后台任务描述 UI / 图片与推理档位安装脚本 | **不适用于 WorkBuddy，保持 DSH 专属** | WorkBuddy 使用自己的任务界面与模型设置，本仓库不会注入其内部 UI，也不会修改 WorkBuddy 的模型或凭证配置 |

WorkBuddy 的 hook 进程只做本地规则判断、状态读写和 transcript 增量读取：不发起网络请求、不上传遥测、不额外调用模型。代价是每次匹配的 hook 事件会启动一次 Node 进程（常见为几十毫秒级）；`PostToolUse` 的转录增量读取避免每次从文件开头扫描。所有钩子异常都 fail-open（输出空对象、退出码 0），不会因插件缺陷阻塞用户提示或工具。公开的 WorkBuddy hook 契约由插件市场加载 `hooks/hooks.json` 并执行命令；本机未安装 WorkBuddy，因此交付前验证的是清单、合成事件、真实临时 transcript/状态文件与 CLI JSON 帧，**尚未在你的 WorkBuddy 桌面端做实机端到端验证**。

## 安装到 DSH

**要求：** DSH `0.3.0-rc.4` 及兼容的 `0.3.x`，或 `0.4.0-rc.2` 及兼容的 `0.4.x`（`package.json` 声明 `engines.dsh: ^0.3.0-rc.4 || ^0.4.0-rc.2`）。插件运行时没有 npm 依赖、不需要原生编译；只带一个纯 Node 的安装配置脚本 `scripts/install-config.mjs`。运行测试需要 Node.js 20+。

仓库根目录本身就是 DSH bundle 包，可直接从 GitHub 安装：

```text
在 DSH 对话中让 Agent 调用：
plugin_manager install_bundle target: "https://github.com/sybsybsyb/dsh-enhancements.git"
```

也可以在已连接到该 DSH profile 的终端中执行（profile 名按实际替换）：

```sh
dsh plugin --profile desktop add https://github.com/sybsybsyb/dsh-enhancements.git
```

安装时 pnpm 会运行本包的 `postinstall` 模型配置脚本。pnpm 11 可能先拦截依赖脚本，此时 DSH/Plugins 页面会提示允许构建脚本：选择 **Allow these scripts and retry**（或让 Agent 用 `plugin_manager` 批准提示的 `pendingBuilds` 后重试），安装脚本才会配置模型能力。安装完成后 DSH 会加载 `@local/dsh-enhancements` 并默认启用；支持 HMR 的 profile 无需重启。在 **Plugins** 页面应能看到 **聊天内阶段汇报、插话引导与任务说明 / In-chat progress, steering and task summaries**。

本地开发时也可以直接安装目录：

```text
plugin_manager install_bundle target: "/absolute/path/to/dsh-enhancements"
```

更新时重新安装新的完整 commit 地址（DSH 对 Git bundle 的自动更新要求完整 40 位 commit）。卸载/停用后原生后台任务面板和繁忙时默认排队行为会恢复。

## 安装脚本：自动配置图片上传与推理强度

从 GitHub 安装后，`postinstall` 会运行 `node scripts/install-config.mjs`，自动定位当前 DSH profile 的 `cordis.patch.yml`，在原有 `llm-pi-ai` → `ali` → `models` 中找到 `deepseek-v4.1-flash-1214`，只给这个模型条目补上 `input: [text, image]` 和 `reasoningEfforts`（`minimal / low / medium / high / xhigh / max`）。它保留你的注释、其他模型、路由、`baseURL` 和凭证引用；写入前在 profile 目录生成 `cordis.patch.yml.bak-dsh-enhancements-<时间戳>` 备份，重复运行是幂等的。

如果 pnpm 拦截了 `postinstall` 或想手动执行/只预览，在插件包目录运行：

```sh
# 自动检测当前 profile（优先 DSH_PROFILE_DIR / INIT_CWD，其次 DSH_HOME/profiles/desktop）
npm run setup:model

# 明确指定 profile；--dry-run 只显示将改什么
node scripts/install-config.mjs --profile-dir "/absolute/path/to/profile" --dry-run
node scripts/install-config.mjs --profile-dir "/absolute/path/to/profile"

# 其他 provider 键或模型 id
node scripts/install-config.mjs --profile-dir "..." --provider ali --model deepseek-v4.1-flash-1214
```

脚本只负责能力元数据，**不会替你填写 API Key、`baseURL` 或新建整个 provider**：

- 如果 profile 里已有 `providers.ali.models`，会更新已有模型；没有这个模型 id 时在已有 `models` 列表追加条目。
- 如果已有 `providers.ali` 但没有 `models:` 块，会创建仅含该目标模型的列表；请确保该 provider 的 `apiKeyEnv` / `baseURL` 已配置。
- 如果 profile 没有 `llm-pi-ai` 或没有 `ali` provider，脚本会给出提示并跳过，不会猜测密钥/端点或破坏配置；这种情况可参考下面手工字段：

```yaml
# 仅示意：合并到你自己的 provider 配置，不要覆盖整个 providers 字典
- id: llm-pi-ai
  name: '@deepseek-ai/dsh-llm-pi-ai'
  config:
    providers:
      ali:
        # ...保留你原有的 apiKeyEnv / baseURL / api 等设置
        models:
          # ...保留其他模型条目
          - id: deepseek-v4.1-flash-1214
            name: deepseek-v4.1-flash-1214
            input: [text, image]
            reasoningEfforts:
              minimal: minimal
              low: low
              medium: medium
              high: high
              xhigh: xhigh
              max: max
```

- 只有网关/模型真正支持视觉时才声明 `image`；实测的 DeepSeek V4.1 Flash 路由可读图。
- `reasoningEfforts` 的键是界面档位，值是发给 OpenAI 兼容网关的 `reasoning_effort`；实际网关需支持这些值。
- 有意未声明 `off`：当前 `dsh-llm-pi-ai` 会把公布 `off` 的模型的未指定请求默认当 `off`，可能关闭原先默认开启的思考；不声明时界面有 `Default`，请求不带该参数，保持原行为。
- 不要把 API Key 写进仓库或 YAML；只引用 DSH 凭证名（如 `ALI_API_KEY`）。
- 这些字段独立于插件运行时：停用插件后图片和推理档位仍在。新设备由安装脚本写入一次，之后不会在每次启动时自动覆盖你的修改。

## 工作方式

### 阶段汇报提示 + 自动软检查

Host 注册系统提示段 `dsh-enhancements:progress-narration`，把相关要求整合为一条紧凑的沟通规则，按三个用户可见情形说明普通助手消息该写什么：

1. **先回应用户的每一条提示词**：适用范围是**每一条人类用户消息**，不是只有第一条。无论初始请求、后续追问、纠正、排队后在下一轮开始执行的提示，还是当前步骤中的插话，都要在调用任何工具前先写一条可见的普通助手回复：确认这条（或同时到达的几条）具体要求了什么、你理解的目标是什么，并简报相关状态或计划——开始/恢复任务时说第一步将做什么；工作中被插话时说之前正在做什么或等什么、当前进展，以及下一步如何调整。不能先调用工具而只在隐藏思考里回应；若它同时是第一个大阶段开场，可一句话兼顾。
2. **大阶段开场（下一步打算）**：进入新的大阶段或切换阶段时，先用一句说明“接下来要做什么、为什么”，例如理解问题 → 实现 → 测试验证 → 交付，或遇到阻塞后改变策略。只在大的阶段边界说，不对每次工具调用或阶段内的常规读取/编辑/重试逐个预告。
3. **约 5 分钟状态汇报（当前进度）**：大约每 5 分钟汇报“现在到哪了”——已完成/查明了什么、正在做什么或等什么、有没有错误/阻塞/计划变化。时间软参考，短任务不刷屏。若状态更新与大阶段开场同时发生，一条消息同时说明当前状态和接下来要做什么。

所有沟通都用普通助手文本，不只放在隐藏思考里；重复失败时说明失败点并换方法。大阶段开场由模型依据阶段变化主动汇报；Host 不会按工具调用次数催促，也不要求每个工具调用都汇报。Host 的自动消息只有两类：每个引入人类用户输入的步骤一条统一的“先回应用户”短提醒，以及约 5 分钟/连续失败的状态兜底。提醒与系统提示使用同一套分工，已删除旧的插话专用提醒，避免重复注入。

**作用范围：仅用户可见的主会话。** DSH 的插件系统提示默认是全局注册的，因此两段提示的 `text` 都按每次 assembly 的 `context.session.header.origin` 求值：当来源是 `subagent` 时返回空文本，子智能体的系统提示不包含 `progress-narration` 或 `interruptible-waits`（本版两段合计约两千余字符，每个子智能体请求可省数百 token）。`side` 重问、`rewind` 等仍面向用户，继续生效。Host 的跟踪器跳过 `origin === 'subagent'` 的 `session/event`；`agent/pre-step` 的回应提醒、自动周期检查和卡死提醒也都不投递给子智能体。忙碌 Enter 的 UI 配置、后台任务一句话说明属于界面层，不增加子智能体模型 token。注意：下文的前台 shell 预检属于执行安全护栏，不是汇报功能，对子智能体的 `pwsh`/`bash` 调用同样生效。

仅靠提示仍可能忘记，因此 Host 还为每个运行中的主会话维护：

| 状态 | 说明 |
|---|---|
| 上次可见助手文本时间 | 只有带非空普通文本的 `assistant/message` 才重置；纯思考/纯工具调用不算进展 |
| 连续失败工具结果数 | 成功工具结果、用户消息、新的可见文本会清零 |
| 下一次软检查时间 | 每轮开始和每次常规更新后重新随机为约 4.5–5.5 分钟；用户插话也会重置 |

**约 5 分钟软检查：** 到期且模型未在流式生成时，插件在下一个步骤边界通过 `agent.inject()` 投递来源为 `dsh-enhancements-progress`（`form: notice`）的私有上下文，提醒模型先发普通聊天更新，主要说明当前做到哪、正在做什么或等什么以及有无错误或阻塞；若恰逢新大阶段开始，再附带一句下一步要做什么。它不是用户消息，不会让 `job_output` 提前返回，也不能在单次已开始的流式输出中途强行插话或伪造模型已完成。内部检查可能以内置的可折叠上下文行进入 Session 日志，这是正常、可重放的行为。

### 引导与等待

`cordis.patch.yml` 将内置 `ui-conversation.busyEnter` 设为 `steer`，并添加 `dsh-enhancements:interruptible-waits` 提示段。对内置已支持让出的 `job_output(wait:true, timeout_ms:30000)`，用户插话会结束等待并返回 `[status: running, user steered]`，后台进程不取消，模型下一步即可响应。不可让出的前台 `pwsh`/`bash` 长等待、`wait_agent` 等其他阻塞调用没有通用强制抢占；插件不会通过中止用户任务来伪造提前返回。等待建议保持原值 30000ms，没有要求缩短。

**每一条用户提示词先回应（方案 A）：** 系统提示第 1 条用一份统一规则覆盖初始请求、追问、排队提示和插话；Host 也只用一条通用提醒配合。监听 `agent/pre-step` waterfall，先 `await next()` 保留其他策略，只在决策为 `enter`、其中实际进入本步骤的消息含有人类来源 `source.kind === 'user'`、且不是子智能体时，把一条来源为 `dsh-enhancements-user-response`（`form: notice`）的短上下文追加到 `decision.messages`。它覆盖：

- idle 时的新请求或首个提示；
- 后续追问、纠正以及排队提示在下一轮真正开始执行时；
- 当前步骤中的一条或多条插话；
- 多条人类消息一起到达：只追加一条提醒，要求逐条确认或合并回应，不刷屏。

普通周期检查、卡死提醒、工具结果等非人类上下文不会触发；已有回应提醒时不重复追加。旧的 `agent/inbox/inserted` 插话专用注入已删除，因此排队消息不会提前收到过期提醒，也不会在 listener 中重入注入。用户消息原样保留、不修改、不代发。子智能体不注入。

### 高风险前台 shell 预检（方案 C）

在 `apply` 中通过 DSH 原生 `ctx.tools.guard()` 注册同步、单调的 guard（官方管线位于可扩展的 `tools/pre-execute` 之后，返回拒绝后任何后置 listener 都不能改回允许）。它只检查即将派发的 `pwsh`/`bash` 调用参数，不执行命令、不改写参数、不自动创建任务：

- `run_in_background: true`：一律放行，即使命令很长或超时值很大。
- 前台调用且显式 `timeoutMs > 30000`：拒绝，例如这次的 `timeoutMs: 600000` 会在进程启动前被拦住。
- 显式 `timeoutMs` 为有限正数且 `<= 30000`：视为已有界，放行；DSH 超时会转后台任务，不会永久卡住当前步骤。
- 未提供有界超时：对命令文本做保守的静态风险分类，以下高置信模式会被拒绝：
  - PowerShell 网络命令/别名（`Invoke-RestMethod`、`Invoke-WebRequest`、`irm`、`iwr`、`curl`/`wget` 等）与其他远程传输、远程 `git clone/fetch/pull/push/ls-remote`；
  - `npm/pnpm/yarn/bun/deno` 的测试、脚本、安装、更新、发布等；`pip/uv/poetry/conda` 等安装下载；`pytest/tox/jest/vitest` 等测试入口；`cargo/go/dotnet/mvn/gradle/make/cmake/tsc/webpack` 等的构建或测试；
  - `winget/choco/scoop/apt/brew` 等系统包安装下载；`docker/podman` 的 build/pull/push/run；
  - 超过 30 秒的 `Start-Sleep`/`sleep`/`timeout /t`、变量/未知时长的 Sleep、循环中的 Sleep/等待。

拒绝时 guard 直接返回简短纠正原因，DSH 把工具结果标为 `isError` 供模型读取，不会启动前台子进程。原因中明确要求：改用 `run_in_background: true`，随后 `job_output(wait: true, timeout_ms: 30000)` 等待；保持有用任务存活、限制重试预算、失败后换镜像或来源。合规调用不增加任何 token；只有被拒绝的违规调用多一次短工具结果与重试。

这是启发式护栏，扫描整段命令文本，极少数仅在注释、提交说明或字符串字面量中出现这些词条的命令，或其实很快的构建/测试，也可能被要求改后台运行；选择后台重跑即可，不影响正确性。没有做命令语义重写，也没有用侵入式 Agent Loop 补丁。

### 后台任务说明

`pwsh`/`bash` 参数本来就有模型填写的一行 `description`，内置任务注册表却用 `command` 当 `label`。本插件：

- Host 注册只读投影 `jobDescriptions`，从已落盘的 `tool/call` 和 `job/registered` 恢复 `jobId -> description`；
- Client 替换内置 `ui-jobs` 视图，用同一套 `sessionPanelActivities`/输出观察协议，行中优先显示说明，没有说明时回退原命令；
- 悬停卡显示任务类型、状态、规范化说明和原命令；展开仍显示原命令、复制按钮与输出；
- 输出为纯文本（去 ANSI、回放同行回车/退格，不保留颜色）。不支持完整终端模拟是已知取舍。

## 文件

| 文件 | 作用 |
|---|---|
| `index.js` | Host：`jobDescriptions` 投影、两段系统提示、`agent/pre-step` 统一回应提醒、进度自动检查、`ctx.tools.guard` 前台 shell 预检 |
| `.codebuddy-plugin/marketplace.json` | WorkBuddy 插件市场根清单，指向原生插件目录 `workbuddy/` |
| `workbuddy/.codebuddy-plugin/plugin.json`, `workbuddy/rules/` | WorkBuddy 原生插件清单与常驻沟通/安全规则 |
| `workbuddy/hooks/hooks.json`, `workbuddy/hooks/*.mjs`, `workbuddy/lib/` | WorkBuddy 的 `UserPromptSubmit` 逐提示回应提醒、`PostToolUse` 周期/失败进展兜底、`PreToolUse` 前台 shell guard，以及与 DSH 共用的纯策略模块 |
| `client.js` | Client：后台任务面板、悬停、输出抽屉、本地化；无其他 Harness Client 运行时 import |
| `cordis.patch.yml` | 关闭内置 `ui-jobs`、设置 `busyEnter: steer`、插入 `@local/dsh-enhancements` |
| `scripts/install-config.mjs` | 安装时幂等配置 `ali/deepseek-v4.1-flash-1214` 的图片输入与推理档位；写前备份，可用 `--dry-run` / `--provider` / `--model` |
| `locale/en.json`, `locale/zh.json`, `icon.svg` | Plugin Manager 元数据与原创图标 |
| `test/` | 不依赖 DSH 或 WorkBuddy 运行时的纯 Node 测试；WorkBuddy 侧使用合成 hook 事件与真实临时 transcript/状态文件 |
| `.github/workflows/test.yml` | GitHub Actions：Node 20/22 跑测试与 `npm pack --dry-run` |

## 本地检查

```sh
npm test
npm pack --dry-run
```

测试覆盖投影折叠、三类进度与回应提醒文案、统一 `agent/pre-step` 对初始/追问/排队/插话/多条消息的触发与去重、子智能体排除、前台 shell 预检的超时与各类命令特征、允许安全/有界/后台调用、guard 清理、等待建议 30000ms 未被缩短、无悬浮进度窗、安装脚本对模型条目的幂等增补/保留自定义配置/CRLF 与缩进；WorkBuddy 侧覆盖市场/插件清单与版本一致、hook 脚本路径和占位符、命令管道 JSON/失败开放、逐提示回应、转录增量可见文本重置、4.5–5.5 分钟周期兜底、连续失败提醒与冷却、子智能体跳过、状态文件清理，以及两宿主共享的同一套 shell 风险策略。CI 不需要安装依赖。

## 兼容性与注意

- 运行环境基于 DSH `0.3.0-rc.4` 开发，并在 DSH `0.4.0-rc.2` 上重新加载验证了 Host guard 与提示注册；浏览器半边使用当前 Client 的 `sessionPanelActivities`、`jobs`、`sessions` 接口，跨大版本仍建议先在非关键会话验证完整 UI。DSH 再升级后应重新验证，必要时调高 `engines.dsh`。
- 插件运行时以只读方式派生状态、不改写 profile，也不发起网络请求或遥测；前台 shell guard 只在派发前拒绝调用，不执行或改写命令。只有安装阶段的 `scripts/install-config.mjs` 会按上述规则修改 profile 的模型条目并先备份。回应提醒与进度提醒是插件来源的 `user/message` 上下文，会进入 Session 历史。
- 阶段汇报的措辞和质量取决于模型遵循；自动提醒只保证下一个可用步骤收到“请先发可见进度”的提示。
- 不包含任何密钥、个人 profile 备份或账号端点；不要将本地 `profile-backup/`、`.dsh/.credentials.yaml` 提交到公开仓库。

## License

[MIT](LICENSE)
