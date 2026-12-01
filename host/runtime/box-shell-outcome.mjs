/** One log line for a Box shell call that did not succeed (result shapes of the exec-daemon Shell RPC). */
export function describeShellOutcome(response) {
  const outcome = response?.result;
  const value = outcome?.value ?? {};
  const lastLine = text => String(text ?? '').trim().split('\n').pop().slice(0, 240);
  const withStderr = head => [head, lastLine(value.stderr)].filter(Boolean).join(': ');
  switch (outcome?.case) {
    case 'success':
      return withStderr(`exit ${value.exitCode}`);
    case 'failure':
      return withStderr(`${value.signal ? `killed by signal ${value.signal}` : `exit ${value.exitCode}`}${value.aborted ? ' (aborted)' : ''}`);
    case 'timeout':
      return `timed out after ${value.timeoutMs}ms`;
    case 'rejected':
      return `rejected: ${value.reason}`;
    case 'spawnError':
    case 'permissionDenied':
      return `${outcome.case}: ${value.error}`;
    default:
      return outcome?.case ?? 'no result';
  }
}
