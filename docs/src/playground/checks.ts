/** What to show and say while a run has no predictive check and PSIS-LOO to read. */
import { el } from './dom.ts';
import { failure } from './views.ts';

/**
 * How the predictive check and PSIS-LOO of a run stand. `unsupported` means that the build of the
 * compiler cannot compute them, so only another build helps. The rest can be tried again.
 */
export type Checks = 'done' | 'running' | 'stopped' | 'unsupported' | { failed: string };

/** The state in one line, for the status region. */
export function checksNews(checks: Checks): string {
  if (typeof checks === 'object') return `Predictive checks failed: ${checks.failed}`;
  return {
    done: 'Predictive checks finished',
    running: 'Computing predictive checks',
    stopped: 'Predictive checks stopped',
    unsupported: 'Predictive checks are not available in this build of the compiler. Reload the page to get the current one.',
  }[checks];
}

/** What to show in place of the results. Null once they are ready. */
export function checksPending(
  checks: Checks,
  on: { stop: () => void; compute: () => void; reload: () => void },
): Node[] | null {
  const state = (title: string, text: string, action: string, act: () => void) => {
    const button = el('button', '', action);
    button.type = 'button';
    button.addEventListener('click', act);
    return el('div', 'num-pg-empty', el('strong', '', title), el('p', '', text), button);
  };
  if (checks === 'done') return null;
  if (checks === 'running') {
    return [
      state('Computing predictive checks', 'You can read the other tabs while this runs.', 'Stop checks', on.stop),
    ];
  }
  if (checks === 'unsupported') {
    return [
      state(
        'This build of the compiler has no predictive checks',
        'Reload the page to get the current one, then sample again. Save your project first, because reloading clears this run and any unsaved changes.',
        'Reload page',
        on.reload,
      ),
    ];
  }
  return [
    ...(typeof checks === 'object' ? [failure(checks.failed)] : []),
    state(
      'Predictive checks are not computed yet',
      'They use the draws of this run. Nothing is sampled again.',
      'Compute checks',
      on.compute,
    ),
  ];
}
