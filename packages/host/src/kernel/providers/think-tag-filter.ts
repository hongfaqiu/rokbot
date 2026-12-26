/**
 * Stateful streaming splitter & static sanitizer that isolates `<think>...</think>`,
 * `<thinking>...</thinking>`, `<thought>...</thought>`, and `<reasoning>...</reasoning>`
 * blocks (both leading and mid-stream) outside Markdown code fences / inline code
 * and routes them to `reasoning` events so internal thoughts never leak into chat replies.
 */

export type ThinkSplitEvent = { type: 'reasoning' | 'text'; delta: string };

const THINK_TAG_NAMES = ['think', 'thinking', 'thought', 'reasoning'] as const;
type ThinkTagName = (typeof THINK_TAG_NAMES)[number];

const OPEN_TAGS = THINK_TAG_NAMES.map((t) => `<${t}>`);
const CLOSE_TAGS = THINK_TAG_NAMES.map((t) => `</${t}>`);
const MAX_LEADING_WS_BUFFER = 64;

export class ThinkTagSplitter {
  private state: 'leading' | 'normal' | 'inside' | 'post-close' | 'done' = 'leading';
  private leadingWsBuffer = '';
  private hasEmittedText = false;
  private tagBuffer = '';
  private closeBuffer = '';
  private activeTag: ThinkTagName | null = null;

  // Code-context tracking (outside thinking blocks) so code examples are never stripped.
  private atLineStart = true;
  private fenceProbe = '';
  private inFence: { char: '`' | '~'; len: number } | null = null;
  private backtickRun = '';
  private inlineBackticks = 0;

  push(delta: string): ThinkSplitEvent[] {
    if (!delta) return [];
    const out: ThinkSplitEvent[] = [];
    this.processChunk(delta, out);
    return out;
  }

  finish(): ThinkSplitEvent[] {
    const out: ThinkSplitEvent[] = [];
    if (this.state === 'inside') {
      if (this.closeBuffer.length > 0) {
        out.push({ type: 'reasoning', delta: this.closeBuffer });
        this.closeBuffer = '';
      }
    } else {
      const trailing = this.leadingWsBuffer + this.fenceProbe + this.backtickRun + this.tagBuffer;
      this.leadingWsBuffer = '';
      this.fenceProbe = '';
      this.backtickRun = '';
      this.tagBuffer = '';
      if (trailing.length > 0) {
        this.emitText(trailing, out);
      }
    }
    this.state = 'done';
    this.activeTag = null;
    return out;
  }

  private emitText(text: string, out: ThinkSplitEvent[]): void {
    if (!text) return;
    if (!this.hasEmittedText && text.trim().length > 0) {
      this.hasEmittedText = true;
    }
    const prev = out[out.length - 1];
    if (prev && prev.type === 'text') {
      prev.delta += text;
    } else {
      out.push({ type: 'text', delta: text });
    }
  }

  private emitReasoning(text: string, out: ThinkSplitEvent[]): void {
    if (!text) return;
    const prev = out[out.length - 1];
    if (prev && prev.type === 'reasoning') {
      prev.delta += text;
    } else {
      out.push({ type: 'reasoning', delta: text });
    }
  }

  private flushLeadingWsAsText(out: ThinkSplitEvent[]): void {
    if (this.leadingWsBuffer.length > 0) {
      const ws = this.leadingWsBuffer;
      this.leadingWsBuffer = '';
      this.emitText(ws, out);
    }
  }

  private processChunk(chunk: string, out: ThinkSplitEvent[]): void {
    let i = 0;
    while (i < chunk.length) {
      if (this.state === 'inside') {
        const closeTag = `</${this.activeTag ?? 'think'}>`;
        this.closeBuffer += chunk.slice(i);
        i = chunk.length;
        const closeIdx = this.closeBuffer.toLowerCase().indexOf(closeTag);
        if (closeIdx >= 0) {
          const reasoningPart = this.closeBuffer.slice(0, closeIdx);
          const afterClose = this.closeBuffer.slice(closeIdx + closeTag.length);
          this.closeBuffer = '';
          this.activeTag = null;
          this.state = 'post-close';
          this.emitReasoning(reasoningPart, out);
          if (afterClose.length > 0) {
            this.processChunk(afterClose, out);
          }
          return;
        }
        const holdLen = closeTag.length - 1;
        if (this.closeBuffer.length > holdLen) {
          const emitLen = this.closeBuffer.length - holdLen;
          const emitPart = this.closeBuffer.slice(0, emitLen);
          this.closeBuffer = this.closeBuffer.slice(emitLen);
          this.emitReasoning(emitPart, out);
        }
        return;
      }

      const ch = chunk[i]!;
      i += 1;

      if (this.state === 'post-close') {
        if (!this.hasEmittedText) {
          if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
            continue;
          }
          this.state = 'leading';
          this.atLineStart = true;
        } else {
          this.state = 'normal';
        }
      }

      // If buffering a candidate `<think...>` or `</think...>` tag
      if (this.tagBuffer.length > 0) {
        this.tagBuffer += ch;
        const lower = this.tagBuffer.toLowerCase();
        const openIdx = OPEN_TAGS.indexOf(lower);
        if (openIdx >= 0) {
          this.activeTag = THINK_TAG_NAMES[openIdx]!;
          this.tagBuffer = '';
          if (!this.hasEmittedText) {
            this.leadingWsBuffer = '';
          }
          this.state = 'inside';
          continue;
        }
        if (CLOSE_TAGS.includes(lower)) {
          // Stray unmatched closing think tag outside a think block: drop tag cleanly.
          this.tagBuffer = '';
          this.state = 'post-close';
          continue;
        }
        if (OPEN_TAGS.some((t) => t.startsWith(lower)) || CLOSE_TAGS.some((t) => t.startsWith(lower))) {
          continue;
        }
        // Not a think tag: flush buffered prefix and continue normal processing.
        const flushed = this.tagBuffer;
        this.tagBuffer = '';
        this.flushLeadingWsAsText(out);
        if (this.state === 'leading') this.state = 'normal';
        this.processNormalNonTagChars(flushed, out);
        continue;
      }

      // Leading whitespace accumulation before first non-whitespace token
      if (this.state === 'leading') {
        if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
          this.leadingWsBuffer += ch;
          if (this.leadingWsBuffer.length > MAX_LEADING_WS_BUFFER) {
            this.flushLeadingWsAsText(out);
            this.state = 'normal';
          }
          continue;
        }
        if (ch === '<') {
          this.tagBuffer = '<';
          continue;
        }
        this.flushLeadingWsAsText(out);
        this.state = 'normal';
      }

      // Normal state: check for potential tag start when outside code fences & inline backticks
      if (
        !this.inFence &&
        this.inlineBackticks === 0 &&
        this.backtickRun.length === 0 &&
        this.fenceProbe.length === 0 &&
        ch === '<'
      ) {
        this.tagBuffer = '<';
        continue;
      }

      this.processNormalChar(ch, out);
    }
  }

  private processNormalNonTagChars(text: string, out: ThinkSplitEvent[]): void {
    for (let j = 0; j < text.length; j++) {
      this.processNormalChar(text[j]!, out);
    }
  }

  private processNormalChar(ch: string, out: ThinkSplitEvent[]): void {
    // Handle pending inline backtick run (when not probing a line-start fence)
    if (this.backtickRun.length > 0) {
      if (ch === '`') {
        this.backtickRun += ch;
        return;
      }
      const run = this.backtickRun;
      this.backtickRun = '';
      if (!this.inFence) {
        if (this.inlineBackticks === 0) {
          this.inlineBackticks = run.length;
        } else if (this.inlineBackticks === run.length) {
          this.inlineBackticks = 0;
        }
      }
      this.emitText(run, out);
      if (ch === '<' && !this.inFence && this.inlineBackticks === 0) {
        this.tagBuffer = '<';
        return;
      }
    }

    // Track line-start fence probes (`   ```lang` or `   ~~~lang`)
    if (this.atLineStart) {
      if (this.fenceProbe.length === 0 && (ch === ' ' || ch === '\t')) {
        this.fenceProbe = ch;
        return;
      }
      if (this.fenceProbe.length > 0 && (ch === ' ' || ch === '\t') && !this.fenceProbe.includes('`') && !this.fenceProbe.includes('~')) {
        this.fenceProbe += ch;
        if (this.fenceProbe.length > 4) {
          const flushed = this.fenceProbe;
          this.fenceProbe = '';
          this.atLineStart = false;
          this.emitText(flushed, out);
        }
        return;
      }
      if (ch === '`' || ch === '~') {
        const trimmed = this.fenceProbe.trimStart();
        if (trimmed.length === 0 || (trimmed[0] === ch && !/[^\s`~]/.test(this.fenceProbe))) {
          this.fenceProbe += ch;
          return;
        }
      }
      if (this.fenceProbe.length > 0) {
        const trimmed = this.fenceProbe.trimStart();
        const fenceChar = trimmed[0];
        if (
          this.inFence &&
          fenceChar === this.inFence.char &&
          trimmed.length >= this.inFence.len &&
          (ch === ' ' || ch === '\t')
        ) {
          this.fenceProbe += ch;
          return;
        }
        const probe = this.fenceProbe;
        this.fenceProbe = '';
        this.atLineStart = false;
        if ((fenceChar === '`' || fenceChar === '~') && trimmed.length >= 3) {
          if (!this.inFence) {
            this.inFence = { char: fenceChar, len: trimmed.length };
            this.inlineBackticks = 0;
          } else if (this.inFence.char === fenceChar && trimmed.length >= this.inFence.len && (ch === '\n' || ch === '\r')) {
            this.inFence = null;
          }
          this.emitText(probe, out);
          if (ch === '\n' || ch === '\r') {
            this.atLineStart = true;
          }
          this.emitText(ch, out);
          return;
        }
        // Not a fence; if it was backticks, count them as inline backticks
        if (fenceChar === '`' && !this.inFence) {
          if (this.inlineBackticks === 0) this.inlineBackticks = trimmed.length;
          else if (this.inlineBackticks === trimmed.length) this.inlineBackticks = 0;
        }
        this.emitText(probe, out);
        if (ch === '<' && !this.inFence && this.inlineBackticks === 0) {
          this.tagBuffer = '<';
          return;
        }
        if (ch === '\n' || ch === '\r') this.atLineStart = true;
        this.emitText(ch, out);
        return;
      }
    }

    // Check closing fence when inside a fenced code block (Wait: line-start handled above, except when line started directly with ```)
    if (!this.inFence && ch === '`') {
      this.backtickRun = '`';
      this.atLineStart = false;
      return;
    }

    if (ch === '\n' || ch === '\r') {
      this.atLineStart = true;
    } else {
      this.atLineStart = false;
    }
    this.emitText(ch, out);
  }
}

export class LeadingThinkTagSplitter extends ThinkTagSplitter {}

/**
 * Strip all `<think>`, `<thinking>`, `<thought>`, `<reasoning>` blocks (including unclosed trailing ones)
 * outside Markdown code fences and inline code spans.
 */
export function stripThinkTagBlocks(raw: string): string {
  if (!raw || !/[<]/.test(raw)) return raw;
  const splitter = new ThinkTagSplitter();
  const events = [...splitter.push(raw), ...splitter.finish()];
  return events
    .filter((e) => e.type === 'text')
    .map((e) => e.delta)
    .join('')
    .replace(/^(?:[ \t]*\r?\n)+/, '');
}
