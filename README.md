# DSH Enhancements

一个零依赖的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）本地插件包，把长时间工作的体验补完整：

- **大阶段开始时说明下一步**：进入新的大阶段或切换阶段（如排查 → 实现 → 测试 → 发布）时，先用一句普通助手消息说明接下来要做什么、为什么；不要求每次工具调用或同一阶段内的常规小步骤都汇报。
- **约 5 分钟状态更新**：大约每 5 分钟用一条普通助手消息汇报当前状况——现在做到哪、已完成或查明了什么、正在做什么或等什么、遇到什么错误或阻塞。时间是软参考，不按固定时钟催报；若大阶段开始恰好与状态更新同时发生，一条消息兼顾两件事。
- **插话先回应再继续**：工作中收到你的插话引导时，先在聊天里直接回应你的要求、简报当前状态和接下来会怎样调整，然后才继续调用工具。
- **自动软提醒**：Host 在约 4.5–5.5 分钟没有看到普通助手文本时，于下一个步骤边界投递一次进度检查；间隔每轮随机，不会每几次工具调用就催促。仅当明显卡在重试循环（连续 5 个失败工具结果、距上次提醒至少 3 分钟）时才更早提醒。
- **工作时不排队**：把 DSH 的 `ui-conversation.busyEnter` 设为 `steer`。运行中直接按 Enter 是**插话引导**，Ctrl+Enter 仍是排队；提示模型用后台任务 + `job_output(wait: true, timeout_ms: 30000)` 等待，等待遇到用户插话会提前让出，后台任务继续运行而不被取消。
- **后台任务一句话说明**：用模型启动 `pwsh`/`bash` 时填写的 `description` 替代任务行里的大段命令行；悬停和展开仍保留原命令与实时输出。

> 界面里没有独立的悬浮进度窗。阶段进展就是模型发出的普通聊天消息。

## 安装到其他设备

**要求：** DSH `0.3.0-rc.4` 及兼容的 `0.3.x`（`package.json` 声明 `engines.dsh: ^0.3.0-rc.4`）。插件运行时没有 npm 依赖、不需要原生编译；只带一个纯 Node 的安装配置脚本 `scripts/install-config.mjs`。运行测试需要 Node.js 20+。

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

Host 注册系统提示段 `dsh-enhancements:progress-narration`，明确区分两种普通助手消息：

1. **大阶段开场（下一步打算）**：进入新的大阶段或切换阶段时，先用一句说明“接下来要做什么、为什么”，例如从理解问题转入实现、从实现转入测试验证、从测试转入打包发布，或遇到阻塞后改变策略。只在大的阶段边界说，不在每次工具调用前、也不在同一阶段内的常规读取/编辑/重试等小步骤前反复预告。非平凡任务的第一大阶段也用这句话开场。
2. **约 5 分钟状态汇报（当前进度）**：大约每 5 分钟汇报“现在到哪了”——已完成/查明了什么、正在做什么或等什么、有没有错误、阻塞或计划变化。时间软参考，短任务不刷屏。若新大阶段恰好同时开始，一条消息同时说明当前状态和接下来要做什么，不重复发两条。

不要只把进展藏在思考或工具调用中；重复失败时停止盲目重试、换方法并说明阻塞。插件不会按工具调用次数或每个助手步骤注入“先说下一步”的提醒；大阶段开场由模型依据阶段变化主动汇报，自动检查只负责约 5 分钟的状态兜底。

仅靠提示仍可能忘记，因此 Host 还为每个运行中的主会话维护：

| 状态 | 说明 |
|---|---|
| 上次可见助手文本时间 | 只有带非空普通文本的 `assistant/message` 才重置；纯思考/纯工具调用不算进展 |
| 连续失败工具结果数 | 成功工具结果、用户消息、新的可见文本会清零 |
| 下一次软检查时间 | 每轮开始和每次常规更新后重新随机为约 4.5–5.5 分钟；用户插话也会重置 |

**约 5 分钟软检查：** 到期且模型未在流式生成时，插件在下一个步骤边界通过 `agent.inject()` 投递来源为 `dsh-enhancements-progress`（`form: notice`）的私有上下文，提醒模型先发普通聊天更新，主要说明当前做到哪、正在做什么或等什么以及有无错误或阻塞；若恰逢新大阶段开始，再附带一句下一步要做什么。它不是用户消息，不会让 `job_output` 提前返回，也不能在单次已开始的流式输出中途强行插话或伪造模型已完成。内部检查可能以内置的可折叠上下文行进入 Session 日志，这是正常、可重放的行为。

### 引导与等待

`cordis.patch.yml` 将内置 `ui-conversation.busyEnter` 设为 `steer`，并添加 `dsh-enhancements:interruptible-waits` 提示段。对内置已支持让出的 `job_output(wait:true, timeout_ms:30000)`，用户插话会结束等待并返回 `[status: running, user steered]`，后台进程不取消，模型下一步即可响应。不可让出的前台 `pwsh`/`bash` 长等待、`wait_agent` 等其他阻塞调用没有通用强制抢占；插件不会通过中止用户任务来伪造提前返回。等待建议保持原值 30000ms，没有要求缩短。

**插话先回应并汇报：** 系统提示第 3 条要求模型在工作时收到用户 steer 后，先在普通助手文本里用 1–3 句直接回应：确认用户说了什么/要求什么，汇报当前做到哪、正在做什么或等什么，并说明下一步会如何调整；然后才继续工具调用，不能只在隐藏思考里回应。Host 还监听 `agent/inbox/inserted`：只有当用户消息确实进入当前步骤的 `next-step`（即真正插话，不是 Ctrl+Enter 排到下一轮）且该 Agent 正在本插件跟踪的回合中时，立即向同一个 `next-step` 追加来源为 `dsh-enhancements-steer-response` 的私有提醒，要求模型先做上述可见回应；同一待处理 steer 不重复注入，排队消息不会被误催。用户消息本身仍是原样，不修改、不代发。

### 后台任务说明

`pwsh`/`bash` 参数本来就有模型填写的一行 `description`，内置任务注册表却用 `command` 当 `label`。本插件：

- Host 注册只读投影 `jobDescriptions`，从已落盘的 `tool/call` 和 `job/registered` 恢复 `jobId -> description`；
- Client 替换内置 `ui-jobs` 视图，用同一套 `sessionPanelActivities`/输出观察协议，行中优先显示说明，没有说明时回退原命令；
- 悬停卡显示任务类型、状态、规范化说明和原命令；展开仍显示原命令、复制按钮与输出；
- 输出为纯文本（去 ANSI、回放同行回车/退格，不保留颜色）。不支持完整终端模拟是已知取舍。

## 文件

| 文件 | 作用 |
|---|---|
| `index.js` | Host：`jobDescriptions` 投影、两段系统提示、进度自动检查、提醒构造 |
| `client.js` | Client：后台任务面板、悬停、输出抽屉、本地化；无其他 Harness Client 运行时 import |
| `cordis.patch.yml` | 关闭内置 `ui-jobs`、设置 `busyEnter: steer`、插入 `@local/dsh-enhancements` |
| `scripts/install-config.mjs` | 安装时幂等配置 `ali/deepseek-v4.1-flash-1214` 的图片输入与推理档位；写前备份，可用 `--dry-run` / `--provider` / `--model` |
| `locale/en.json`, `locale/zh.json`, `icon.svg` | Plugin Manager 元数据与原创图标 |
| `test/` | 不依赖 DSH 的纯 Node 测试 |
| `.github/workflows/test.yml` | GitHub Actions：Node 20/22 跑测试与 `npm pack --dry-run` |

## 本地检查

```sh
npm test
npm pack --dry-run
```

测试覆盖投影折叠、提醒消息/等待建议（30000ms 未被缩短）、无悬浮进度窗、安装脚本对模型条目的幂等增补/保留自定义配置/CRLF 与缩进，以及打包内容。CI 不需要安装依赖。

## 兼容性与注意

- 运行环境基于 DSH `0.3.0-rc.4` 开发，浏览器半边使用当前 Client 的 `sessionPanelActivities`、`jobs`、`sessions` 接口；DSH 升级后请先在新版本验证，必要时调高 `engines.dsh`。
- 插件运行时以只读方式派生状态、不改写 profile，也不发起网络请求或遥测；只有安装阶段的 `scripts/install-config.mjs` 会按上述规则修改 profile 的模型条目并先备份。自动提醒是插件来源的 `user/message` 上下文，会进入 Session 历史。
- 阶段汇报的措辞和质量取决于模型遵循；自动提醒只保证下一个可用步骤收到“请先发可见进度”的提示。
- 不包含任何密钥、个人 profile 备份或账号端点；不要将本地 `profile-backup/`、`.dsh/.credentials.yaml` 提交到公开仓库。

## License

[MIT](LICENSE)
