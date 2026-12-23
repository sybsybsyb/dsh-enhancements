// Pure tests for the install-time profile patch helper. No external YAML package required.
import { configureModelCapabilities, DEFAULTS } from '../scripts/install-config.mjs'
const assert = (condition, message) => { if (!condition) throw new Error(message) }

const fixture = `# user comment stays
- id: llm-pi-ai
  name: "@deepseek-ai/dsh-llm-pi-ai"
  config:
    providers:
      ali:
        displayName: ali
        apiKeyEnv: ALI_API_KEY
        api: openai-completions
        baseURL: https://example.invalid/compatible-mode/v1
        models:
          - id: deepseek-v4.1-flash-1214
            name: deepseek-v4.1-flash-1214
          - id: other-model
            name: other-model
      other-provider:
        models:
          - id: deepseek-v4.1-flash-1214
            name: duplicate-in-other-route-must-not-be-touched
- id: ui-chat
  name: "@deepseek-ai/dsh-client-ui-chat"
  config:
    transcriptView: standard
`
const first = configureModelCapabilities(fixture)
assert(first.changed, 'existing target entry should be configured')
assert(first.note.includes('added input and reasoningEfforts'), 'note lists both added fields: ' + first.note)
assert(first.text.includes('          - id: deepseek-v4.1-flash-1214\n            name: deepseek-v4.1-flash-1214\n            input:\n              - text\n              - image\n            reasoningEfforts:\n              minimal: minimal\n              low: low\n              medium: medium\n              high: high\n              xhigh: xhigh\n              max: max\n          - id: other-model'), 'fields inserted under ali target in correct order/indentation')
assert(first.text.includes('# user comment stays'), 'comment preserved')
assert(first.text.includes('baseURL: https://example.invalid/compatible-mode/v1'), 'unrelated provider settings preserved')
assert(!first.text.includes('reasoning:\n'), 'does not set route-level reasoning default')
assert(!/\boff:/.test(first.text), 'does not declare off')
assert(first.text.includes('duplicate-in-other-route-must-not-be-touched'), 'duplicate id in another provider untouched')
assert((first.text.match(/^\s+input:$/gm) || []).length === 1, 'only one input key added')
assert((first.text.match(/^\s+reasoningEfforts:$/gm) || []).length === 1, 'only one reasoningEfforts key added')
const second = configureModelCapabilities(first.text)
assert(!second.changed && second.text === first.text, 'second run is idempotent')
assert(second.note.includes('already declares input and reasoningEfforts'), 'idempotent note')

const custom = fixture.replace('            name: deepseek-v4.1-flash-1214\n', '            name: deepseek-v4.1-flash-1214\n            input: [text]\n')
const customResult = configureModelCapabilities(custom)
assert(customResult.changed && customResult.note.includes('added reasoningEfforts') && !customResult.note.includes('input'), 'existing input is kept custom: ' + customResult.note)
assert(customResult.text.includes('            input: [text]\n'), 'custom input preserved')
assert(!customResult.text.includes('            input:\n'), 'does not add duplicate input key')

const noTarget = fixture.replace(/          - id: deepseek-v4\.1-flash-1214\n            name: deepseek-v4\.1-flash-1214\n(?=          - id: other-model)/, '')
const appended = configureModelCapabilities(noTarget)
assert(appended.changed && appended.note.includes('appended model'), 'missing model appended to existing provider')
assert(appended.text.includes('          - id: other-model\n            name: other-model\n          - id: deepseek-v4.1-flash-1214\n            name: deepseek-v4.1-flash-1214\n            input:\n              - text\n              - image\n'), 'new entry placed after last model with matching indentation')
assert(appended.text.includes('      other-provider:\n        models:\n          - id: deepseek-v4.1-flash-1214\n            name: duplicate-in-other-route-must-not-be-touched'), 'other provider unchanged after append')
assert(configureModelCapabilities(noTarget, { provider: 'other-provider' }).note.includes('added input and reasoningEfforts'), 'provider option selects a different route')
assert(!configureModelCapabilities(fixture, { provider: 'missing' }).changed, 'missing provider is skipped rather than guessed')
assert(configureModelCapabilities('[]\n').note.includes('no llm-pi-ai entry'), 'missing entry is skipped')
assert(DEFAULTS.provider === 'ali' && DEFAULTS.model === 'deepseek-v4.1-flash-1214' && DEFAULTS.input.join(',') === 'text,image', 'defaults target the configured model')

const crlf = fixture.replace(/\n/g, '\r\n')
const crlfResult = configureModelCapabilities(crlf)
assert(crlfResult.changed && crlfResult.text.includes('\r\n            input:\r\n'), 'CRLF line endings preserved')
assert(!/[^\r]\n/.test(crlfResult.text), 'CRLF output has no bare LF')

const modelsAbsent = fixture.replace(/        models:\n          - id: deepseek-v4\.1-flash-1214\n            name: deepseek-v4\.1-flash-1214\n          - id: other-model\n            name: other-model\n/, '')
const createdModels = configureModelCapabilities(modelsAbsent)
assert(createdModels.changed && createdModels.note.includes('added models list'), 'existing provider without models gets a models list')
assert(createdModels.text.includes('        models:\n          - id: deepseek-v4.1-flash-1214\n            name: deepseek-v4.1-flash-1214\n            input:\n              - text\n              - image\n            reasoningEfforts:\n              minimal: minimal\n'), 'models list indentation correct: ' + createdModels.text.slice(0, 900))
console.log('install-config tests passed')
