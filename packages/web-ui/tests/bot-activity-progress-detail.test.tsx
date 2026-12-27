import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { TolerantTranscriptEntry } from '@rokbot/protocol';
import {
  BotActivityRow,
  evaluateBotActivity,
  extractToolActivityDetail,
  formatToolElapsed,
} from '@/components/chat/BotActivityRow';

describe('BotActivityRow transparent progress detail', () => {
  it('formats per-tool elapsed time and scrubs secrets from detail previews', () => {
    expect(formatToolElapsed(0)).toBe('');
    expect(formatToolElapsed(9)).toBe('');
    expect(formatToolElapsed(10)).toBe('10s');
    expect(formatToolElapsed(59)).toBe('59s');
    expect(formatToolElapsed(75)).toBe('1m 15s');
    expect(formatToolElapsed(120)).toBe('2m');

    const detail = extractToolActivityDetail({
      kind: 'tool-call',
      id: 'tc-1',
      name: 'box_exec',
      input: { command: 'curl -H "Authorization: Bearer sk-1234567890abcdef" https://example.test' },
    } as never);
    expect(detail).toBeTruthy();
    expect(detail).not.toContain('sk-1234567890');
    expect(detail).toContain('***');
  });

  it('exposes activeToolDetail, turnToolCount, and renders step counter between tool steps', () => {
    const now = Date.now();
    const entries = [
      { kind: 'message', id: 'u1', role: 'user', content: 'test tts', timestampMs: now - 30_000 },
      { kind: 'tool-call', id: 'tc1', toolCallId: 'c1', name: 'box_exec', input: { command: 'ls -la' }, status: 'completed', timestampMs: now - 25_000 },
      { kind: 'tool-result', id: 'tr1', toolCallId: 'c1', output: 'ok', timestampMs: now - 24_000 },
      { kind: 'tool-call', id: 'tc2', toolCallId: 'c2', name: 'box_exec', input: { command: 'ssh mbp echo hi' }, status: 'running', timestampMs: now - 15_000 },
    ] as unknown as TolerantTranscriptEntry[];

    const evalRes = evaluateBotActivity({ entries, isRunning: true, nowMs: now });
    expect(evalRes.activeToolName).toBe('box_exec');
    expect(evalRes.activeToolDetail).toBe('ssh mbp echo hi');
    expect(evalRes.turnToolCount).toBe(2);

    render(
      <BotActivityRow
        agentId="b1"
        agentName="Bot"
        entries={entries}
        isRunning
        lang="zh"
        immediate
      />,
    );
    expect(screen.getByTestId('chat-activity-detail').textContent).toContain('ssh mbp echo hi');
    expect(screen.getByTestId('chat-activity-tool-timer').textContent).toMatch(/1[456]s/);

    // Between tool steps with >= 2 tool calls, shows step counter instead of generic phrase
    const betweenEntries = [
      { kind: 'message', id: 'u1', role: 'user', content: 'test tts', timestampMs: now - 30_000 },
      { kind: 'tool-call', id: 'tc1', toolCallId: 'c1', name: 'box_exec', input: { command: 'a' }, status: 'completed', timestampMs: now - 25_000 },
      { kind: 'tool-result', id: 'tr1', toolCallId: 'c1', output: 'ok', timestampMs: now - 24_000 },
      { kind: 'tool-call', id: 'tc2', toolCallId: 'c2', name: 'box_exec', input: { command: 'b' }, status: 'completed', timestampMs: now - 15_000 },
      { kind: 'tool-result', id: 'tr2', toolCallId: 'c2', output: 'ok', timestampMs: now - 14_000 },
    ] as unknown as TolerantTranscriptEntry[];
    render(
      <BotActivityRow
        agentId="b2"
        agentName="Bot2"
        entries={betweenEntries}
        isRunning
        lang="zh"
        immediate
      />,
    );
    const labels = screen.getAllByTestId('chat-activity-label').map((n) => n.textContent);
    expect(labels.some((t) => t?.includes('第 2 步'))).toBe(true);
  });
});
