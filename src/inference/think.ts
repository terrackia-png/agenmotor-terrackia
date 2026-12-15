/**
 * E3.2: Qwen3-30B-A3B (the original, with thinking mode) can put a <think>...</think> block
 * before its answer. That block is private reasoning, not an answer and not a tool call:
 * it is removed before anything interprets the content (tool-call handling, planner JSON,
 * turn storage, logs, audit records). Only its length is kept, never its text.
 *
 * Handled shapes:
 *   "<think>...</think>answer"         one or more closed blocks anywhere
 *   "...</think>answer"                the chat template opened <think> in the prompt
 *   "answer<think>... (truncated)"     an unclosed block runs to the end
 * The Instruct-2507 variant never emits these tags; its content passes through unchanged.
 */
export interface SplitThinking {
  /** The content with every thinking block removed. */
  content: string;
  /** Characters of reasoning removed (0 when there was none). */
  thinkingChars: number;
}

const OPEN = /<think>/i;
const CLOSE = /<\/think>/i;
const CLOSED_BLOCK = /<think>[\s\S]*?<\/think>/gi;

export function splitThinking(raw: string): SplitThinking {
  if (!raw || (!OPEN.test(raw) && !CLOSE.test(raw))) return { content: raw, thinkingChars: 0 };
  let rest = raw;
  let removed = 0;

  // A closing tag before any opening tag: the template opened <think> in the prompt.
  const firstClose = rest.search(CLOSE);
  const firstOpen = rest.search(OPEN);
  if (firstClose >= 0 && (firstOpen < 0 || firstClose < firstOpen)) {
    const end = firstClose + "</think>".length;
    removed += end;
    rest = rest.slice(end);
  }

  rest = rest.replace(CLOSED_BLOCK, (block) => {
    removed += block.length;
    return "";
  });

  // An opening tag that never closes (generation cut off): drop it to the end.
  const unclosed = rest.search(OPEN);
  if (unclosed >= 0) {
    removed += rest.length - unclosed;
    rest = rest.slice(0, unclosed);
  }

  // Stray closing tags left over (malformed output) are removed too.
  rest = rest.replace(/<\/think>/gi, (tag) => {
    removed += tag.length;
    return "";
  });

  return { content: rest.trim(), thinkingChars: removed };
}
