import { describe, it, expect, vi, beforeEach } from 'vitest'

const anthropicCreate = vi.fn()
const openaiCreate = vi.fn()
vi.mock('@/app/lib/agents/anthropic-client', () => ({ default: { messages: { create: anthropicCreate } } }))
vi.mock('@/app/lib/agents/openai-client', () => ({ default: { chat: { completions: { create: openaiCreate } } } }))

const { complete, IncompleteResponseError } = await import('./complete')

const claude = { provider: 'anthropic', model: 'claude-sonnet-5-5', effort: 'medium' } as const
const gpt = { provider: 'openai', model: 'gpt-6.2-sol' } as const
const params = { system: 'sys', user: 'hi', maxTokens: 1000 }

function claudeMessage(stop_reason: string, content: unknown[]) {
  return { model: 'claude-sonnet-5-5', stop_reason, content, usage: { input_tokens: 10, output_tokens: 20 } }
}

describe('complete — Claude', () => {
  beforeEach(() => anthropicCreate.mockReset())

  it('returns only the text blocks, skipping thinking', async () => {
    anthropicCreate.mockResolvedValue(
      claudeMessage('end_turn', [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Hello ' }, { type: 'text', text: 'world' }])
    )
    const out = await complete(claude, params)
    expect(out).toMatchObject({ text: 'Hello world', model: 'claude-sonnet-5-5', inputTokens: 10, outputTokens: 20 })
  })

  it('sends effort and no temperature', async () => {
    anthropicCreate.mockResolvedValue(claudeMessage('end_turn', [{ type: 'text', text: 'ok' }]))
    await complete(claude, params)
    const req = anthropicCreate.mock.calls[0][0]
    expect(req.output_config).toEqual({ effort: 'medium' })
    expect(req).not.toHaveProperty('temperature')
  })

  it.each(['refusal', 'max_tokens'])('throws when the response stopped for %s', async (reason) => {
    anthropicCreate.mockResolvedValue(claudeMessage(reason, [{ type: 'text', text: 'partial' }]))
    await expect(complete(claude, params)).rejects.toBeInstanceOf(IncompleteResponseError)
  })
})

describe('complete — OpenAI', () => {
  beforeEach(() => openaiCreate.mockReset())

  function chat(finish_reason: string, content: string | null, refusal: string | null = null) {
    return { model: 'gpt-6.2-sol', choices: [{ finish_reason, message: { content, refusal } }], usage: { prompt_tokens: 5, completion_tokens: 7 } }
  }

  it('returns the message text and asks for JSON when requested', async () => {
    openaiCreate.mockResolvedValue(chat('stop', '{"a":1}'))
    const out = await complete(gpt, { ...params, json: true })
    expect(out).toMatchObject({ text: '{"a":1}', model: 'gpt-6.2-sol', inputTokens: 5, outputTokens: 7 })
    const req = openaiCreate.mock.calls[0][0]
    expect(req.response_format).toEqual({ type: 'json_object' })
    expect(req.max_completion_tokens).toBe(1000)
    expect(req).not.toHaveProperty('temperature')
  })

  it('throws when cut off or refused', async () => {
    openaiCreate.mockResolvedValue(chat('length', 'partial'))
    await expect(complete(gpt, params)).rejects.toBeInstanceOf(IncompleteResponseError)
    openaiCreate.mockResolvedValue(chat('stop', null, 'I cannot help with that'))
    await expect(complete(gpt, params)).rejects.toBeInstanceOf(IncompleteResponseError)
  })
})
