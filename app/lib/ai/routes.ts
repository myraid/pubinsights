/**
 * Which model runs each AI job. Change a model here, not in the agents.
 *
 * Writing a section (and regenerating one) uses the manuscript's selected writer,
 * so two writers can be compared side by side on the same outline.
 */

export type Provider = 'anthropic' | 'openai'
export type Effort = 'low' | 'medium' | 'high'

export interface Route {
  provider: Provider
  model: string
  /** Claude only: thinking depth. Omitted means the model's default. */
  effort?: Effort
}

const SONNET = 'claude-sonnet-5-5'
const HAIKU = 'claude-haiku-5-5'

export const ROUTES = {
  // Structure and voice: what downstream writing builds on.
  'outline.generate': { provider: 'anthropic', model: SONNET, effort: 'medium' },
  'section.plan': { provider: 'anthropic', model: SONNET, effort: 'medium' },
  'style.extract': { provider: 'anthropic', model: SONNET, effort: 'medium' },

  // Local edits and editorial checks. Substantive rewrites go to the writer.
  'section.copyedit': { provider: 'anthropic', model: HAIKU, effort: 'low' },
  'section.summarize': { provider: 'anthropic', model: HAIKU, effort: 'low' },
  'chapter.summarize': { provider: 'anthropic', model: HAIKU, effort: 'low' },
  'content.validate': { provider: 'anthropic', model: HAIKU, effort: 'medium' },

  // Marketing copy and extraction from competitor listings.
  'social.generate': { provider: 'openai', model: 'gpt-6-luna' },
  'market.extract': { provider: 'openai', model: 'gpt-6-luna' },
  // Analysis over normalized Amazon and Trends data.
  'market.analyze': { provider: 'openai', model: 'gpt-6.1-terra' },
} as const satisfies Record<string, Route>

export type Job = keyof typeof ROUTES

/** Writers a manuscript can select for section.write and section.rewrite. */
export const WRITERS = {
  [SONNET]: { provider: 'anthropic', model: SONNET, effort: 'high' },
  'gpt-6.2-sol': { provider: 'openai', model: 'gpt-6.2-sol' },
} as const satisfies Record<string, Route>

export type WriterId = keyof typeof WRITERS
export const DEFAULT_WRITER: WriterId = SONNET

export function isWriterId(id: unknown): id is WriterId {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(WRITERS, id)
}

/** The manuscript's writer, or the default when it has none or names an unknown one. */
export function writerRoute(writerModel: unknown): Route {
  return WRITERS[isWriterId(writerModel) ? writerModel : DEFAULT_WRITER]
}
