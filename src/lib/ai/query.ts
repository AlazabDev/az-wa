import type { ChatMessage } from './types'

/**
 * The text to retrieve knowledge against: the most recent customer
 * (`user`) turn in the conversation context. Falls back to the last
 * message of any role, then empty string. Shared by the draft route and
 * the auto-reply bot so both query the knowledge base the same way.
 */
export function latestUserMessage(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') return messages[i].content
  }
  return messages.length > 0 ? messages[messages.length - 1].content : ''
}

/** Keep only user-authored turns from the untrusted playground request. */
export function sanitizePlaygroundMessages(value: unknown, maxTurns = 20): ChatMessage[] {
  if (!Array.isArray(value)) return [];

  const messages = value.filter((message): message is ChatMessage => {
    if (!message || typeof message !== 'object') return false;
    const candidate = message as Record<string, unknown>;
    return (
      candidate.role === 'user' &&
      typeof candidate.content === 'string' &&
      candidate.content.trim().length > 0
    );
  });

  const limit = Math.max(1, Math.min(20, Math.trunc(maxTurns)));
  return messages.slice(-limit);
}
