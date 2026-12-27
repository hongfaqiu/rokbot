import { canonicalJsonStringify } from '../providers/canonical-json.js';

const CODE_OR_CONFIG_EXT_RE =
  /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|kts|swift|c|cc|cpp|h|hpp|rb|php|sh|bash|zsh|sql|ya?ml|json|toml|xml|css|scss|html|svelte|vue|gradle|plist)$/i;

const VERIFICATION_CMD_RE =
  /(?:^|[\s;&|])(?:pnpm|npm|yarn|bun|npx|vitest|jest|mocha|pytest|python3?\s+-m\s+(?:pytest|unittest)|go\s+(?:test|vet|build)|cargo\s+(?:test|check|build)|swift\s+(?:test|build)|\.\/gradlew|gradle|mvn|tsc|eslint|ruff|mypy|flake8|node\s+--test|make\s+(?:test|check|build))\b/i;

export function isCodeOrConfigFile(filePath: string): boolean {
  const p = String(filePath ?? '').trim();
  if (!p) return false;
  return CODE_OR_CONFIG_EXT_RE.test(p);
}

export function isVerificationCommand(cmd: string): boolean {
  const s = String(cmd ?? '').trim();
  if (!s) return false;
  return VERIFICATION_CMD_RE.test(s);
}

export class TurnVerificationTracker {
  private readonly editedFiles = new Set<string>();
  private ranVerification = false;
  private nudged = false;

  recordToolCall(toolName: string, args: Record<string, unknown>, isError: boolean): void {
    if (isError) return;
    if (toolName === 'box_write_file' || toolName === 'box_edit_file') {
      const p = typeof args.path === 'string' ? args.path.trim() : '';
      if (p && isCodeOrConfigFile(p)) {
        this.editedFiles.add(p);
      }
      return;
    }
    if (toolName === 'box_apply_patch' && Array.isArray(args.edits)) {
      for (const edit of args.edits) {
        const p =
          edit && typeof edit === 'object' && typeof (edit as { path?: unknown }).path === 'string'
            ? (edit as { path: string }).path.trim()
            : '';
        if (p && isCodeOrConfigFile(p)) {
          this.editedFiles.add(p);
        }
      }
      return;
    }
    if (toolName === 'box_exec' || toolName === 'await_shell') {
      const cmd = typeof args.command === 'string' ? args.command : '';
      if (cmd && isVerificationCommand(cmd)) {
        this.ranVerification = true;
      }
    }
  }

  shouldNudgeVerification(opts: {
    offeredToolNames: ReadonlySet<string>;
    remainingSteps: number;
    isDemoLlmMode?: boolean;
    skipForVoiceOrCompanion?: boolean;
  }): string | null {
    if (this.nudged) return null;
    if (process.env.ROKBOT_VERIFICATION_GATE === '0') return null;
    if (opts.isDemoLlmMode || opts.skipForVoiceOrCompanion) return null;
    if (this.editedFiles.size === 0 || this.ranVerification) return null;
    if (opts.remainingSteps < 2) return null;
    if (!opts.offeredToolNames.has('box_exec')) return null;

    this.nudged = true;
    const files = [...this.editedFiles].slice(0, 6).join(', ');
    return (
      `<system-reminder>Verification check: you edited code/config file(s) (${files}) in this turn ` +
      `without running a build, typecheck, or test command. Before claiming completion, run the relevant ` +
      `verification command via \`box_exec\` (or briefly note why verification cannot be run).</system-reminder>`
    );
  }
}

export class RepeatToolReminderTracker {
  private readonly counts = new Map<string, number>();
  private readonly remindedAt = new Set<string>();

  observe(toolName: string, args: Record<string, unknown>): {
    count: number;
    reminder: string | null;
    shouldBreak: boolean;
  } {
    const key = `${toolName}:${canonicalJsonStringify(args)}`;
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);

    if (count >= 8) {
      return {
        count,
        reminder:
          `<system-reminder>Repeated identical call detected: \`${toolName}\` has now been called ${count} times ` +
          `with the exact same arguments. Stop repeating it and either change approach or report the blocker.</system-reminder>`,
        shouldBreak: true,
      };
    }

    if ((count === 3 || count === 5) && !this.remindedAt.has(`${key}:${count}`)) {
      this.remindedAt.add(`${key}:${count}`);
      return {
        count,
        reminder:
          `<system-reminder>Notice: you have called \`${toolName}\` ${count} times with identical arguments. ` +
          `Inspect the previous result carefully and change your approach, narrow the query, or finish with what you have.</system-reminder>`,
        shouldBreak: false,
      };
    }

    return { count, reminder: null, shouldBreak: false };
  }

  reset(): void {
    this.counts.clear();
    this.remindedAt.clear();
  }
}
