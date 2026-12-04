/** Runs the GitHub CLI on the host with a scrubbed, non-interactive environment. */

import { scrubbedParentEnv } from '@deepseek-ai/dsh-subprocess'
import { execa } from 'execa'

/** Complete output of one `gh` invocation that ran to an exit code. */
export interface GhOutput {
  /** Process exit code. */
  readonly exitCode: number
  /** Standard output without its final newline. */
  readonly stdout: string
  /** Standard error without its final newline. */
  readonly stderr: string
}

/** Runs `gh` with literal arguments; rejects when the process cannot run to an exit code. */
export type GhRunner = (args: readonly string[], signal: AbortSignal, input?: string) => Promise<GhOutput>

/** Resolved executable and limits for `gh`. */
export interface GhConfig {
  /** Executable name or absolute host path. */
  readonly ghCommand: string
  /** Deadline in milliseconds for one invocation. */
  readonly timeoutMs: number
  /** Maximum captured bytes per output stream. */
  readonly maxOutputBytes: number
}

/** Thrown when the `gh` executable cannot start, for example because it is not installed. */
export class GhUnavailableError extends Error {
  override name = 'GhUnavailableError'
}

/** Thrown when one invocation outlives `timeoutMs`; the process is killed. */
export class GhTimeoutError extends Error {
  override name = 'GhTimeoutError'
}

/** Thrown when an output stream exceeds `maxOutputBytes`; the process is killed. */
export class GhOutputLimitError extends Error {
  override name = 'GhOutputLimitError'
}

/**
 * Terminate a detached child and everything it spawned.
 *
 * `gh` can sit behind `sh` (a wrapper script or a Git alias): killing only the
 * leader leaves descendants holding the inherited pipes open, so the call stays
 * pending long past its deadline. The runner therefore leads its own process
 * group and the whole group is signalled here.
 * @param pid - process-group leader, when the child started.
 */
function killProcessGroup(pid: number | undefined): void {
  if (pid === undefined) return
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    // The group is already gone, or the child never became a group leader.
    try { process.kill(pid, 'SIGKILL') } catch { /* Already exited. */ }
  }
}

/**
 * Build a runner for `gh` on the host. The child inherits the scrubbed parent
 * environment, so variables whose names contain KEY, PASSWORD, SECRET, or
 * TOKEN never reach it and `gh` authenticates from its own credential store.
 * Prompts, update notices, pagers, and colors are disabled.
 * @param config - executable and limits.
 * @returns the runner.
 */
export function ghRunner(config: GhConfig): GhRunner {
  return async (args, signal, input) => {
    // The child leads its own process group so a deadline can end the whole
    // tree; the timeout is therefore enforced here rather than by `execa`,
    // whose own deadline kills the leader only.
    const subprocess = execa(config.ghCommand, args, {
      env: { ...scrubbedParentEnv(), GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_PAGER: '', NO_COLOR: '1', CLICOLOR: '0' },
      extendEnv: false,
      ...input === undefined ? { stdin: 'ignore' as const } : { input },
      reject: false,
      cancelSignal: signal,
      maxBuffer: config.maxOutputBytes,
      detached: true,
    })
    // Held in an object: a single assignment inside the deadline callback would
    // otherwise stay narrowed to `false` for the checks below.
    const deadlineState = { timedOut: false }
    const deadline = setTimeout(() => {
      deadlineState.timedOut = true
      killProcessGroup(subprocess.pid)
    }, config.timeoutMs)
    let result
    try {
      result = await subprocess
    } finally {
      clearTimeout(deadline)
    }
    const command = ['gh', ...args.slice(0, 1)].join(' ')
    if (result.isCanceled) throw signal.reason
    if (deadlineState.timedOut) throw new GhTimeoutError(`${command} timed out after ${config.timeoutMs}ms`)
    if (result.isMaxBuffer) throw new GhOutputLimitError(`${command} output exceeds maxOutputBytes`)
    // A result without an exit code failed before the process ran; execa then always sets shortMessage.
    if (result.exitCode === undefined) throw new GhUnavailableError(`gh could not start: ${String(result.shortMessage)}`)
    return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr }
  }
}
