import type Anthropic from '@anthropic-ai/sdk'
import anthropic from '@/app/lib/agents/anthropic-client'
import openai from '@/app/lib/agents/openai-client'
import type { Route } from './routes'

export interface CompleteParams {
  system: string
  user: string
  /** Output ceiling. On Claude it also covers thinking, so leave headroom. */
  maxTokens: number
  /** Ask OpenAI for a JSON object. Claude follows the JSON instructions in the prompt. */
  json?: boolean
}

export interface Completion {
  text: string
  model: string
  inputTokens?: number
  outputTokens?: number
}

/** The model declined or was cut off; the caller should fail the request (and refund). */
export class IncompleteResponseError extends Error {
  constructor(model: string, reason: string) {
    super(`${model} did not finish (${reason})`)
    this.name = 'IncompleteResponseError'
  }
}

/** Text of a finished Claude response. Thinking blocks are skipped. */
export function claudeText(res: Anthropic.Message): string {
  if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') {
    throw new IncompleteResponseError(res.model, res.stop_reason)
  }
  return res.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('')
}

/** One request to whichever provider and model the route names. */
export async function complete(route: Route, p: CompleteParams): Promise<Completion> {
  if (route.provider === 'anthropic') {
    const res = await anthropic.messages.create({
      model: route.model,
      max_tokens: p.maxTokens,
      system: p.system,
      messages: [{ role: 'user', content: p.user }],
      ...(route.effort ? { output_config: { effort: route.effort } } : {}),
    })
    return {
      text: claudeText(res),
      model: res.model,
      inputTokens: res.usage.input_tokens,
      outputTokens: res.usage.output_tokens,
    }
  }

  const res = await openai.chat.completions.create({
    model: route.model,
    max_completion_tokens: p.maxTokens,
    messages: [
      { role: 'system', content: p.system },
      { role: 'user', content: p.user },
    ],
    ...(p.json ? { response_format: { type: 'json_object' as const } } : {}),
  })
  const choice = res.choices[0]
  if (!choice || choice.finish_reason !== 'stop' || choice.message.refusal || !choice.message.content) {
    throw new IncompleteResponseError(route.model, choice?.message.refusal ? 'refusal' : choice?.finish_reason ?? 'no choices')
  }
  return {
    text: choice.message.content,
    model: res.model,
    inputTokens: res.usage?.prompt_tokens,
    outputTokens: res.usage?.completion_tokens,
  }
}
