import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { StructuredMemoryList } from '@/components/common/StructuredMemoryList';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';

describe('Issue #803: StructuredMemoryList worker_summary source label', () => {
  beforeEach(() => {
    useUiStore.setState({ toasts: [] });
  });

  const entry = {
    id: 'mem-1',
    category: 'fact' as const,
    content: 'Staging Redis runs on redis-staging.internal:6380',
    status: 'active' as const,
    source: 'worker_summary',
  };

  it('renders Chinese label for worker_summary source', () => {
    useSessionStore.setState({ lang: 'zh' });
    render(
      <StructuredMemoryList
        scope="agent"
        agentId="bot-1"
        entries={[entry]}
        onRefresh={() => {}}
      />,
    );
    expect(screen.getByText('子任务沉淀')).toBeInTheDocument();
  });

  it('renders English label for worker_summary source', () => {
    useSessionStore.setState({ lang: 'en' });
    render(
      <StructuredMemoryList
        scope="agent"
        agentId="bot-1"
        entries={[entry]}
        onRefresh={() => {}}
      />,
    );
    expect(screen.getByText('worker')).toBeInTheDocument();
  });
});
