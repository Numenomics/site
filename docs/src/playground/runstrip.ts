/** The line under the commands. It shows the size of the next run, or the chains of this one. */
import { el } from './dom';
import type { ChainState } from './pool';
import { advice, describe, progress, type Estimate } from './resources';

/** More lanes than this are too thin to tell apart, so only the counts are shown. */
const MAX_LANES = 64;

export function runStrip(node: HTMLElement, onStop: () => void) {
  const text = el('span', 'num-pg-run-text');
  const note = el('span', 'num-pg-run-note');
  const lanes = el('span', 'num-pg-lanes');
  lanes.setAttribute('aria-hidden', 'true');
  const stop = el('button', '', 'Stop');
  stop.type = 'button';
  stop.addEventListener('click', onStop);
  node.replaceChildren(text, note, lanes, stop);

  const show = (tier: string, main: string, aside: string) => {
    node.dataset.tier = tier;
    text.textContent = main;
    note.textContent = aside;
    note.hidden = !aside;
    lanes.hidden = true;
    stop.hidden = true;
  };
  return {
    estimate(e: Estimate, wallMs: number | null, extra = '') {
      show(e.within_safe_bounds ? e.warning_tier : 'blocked', describe(e, wallMs), advice(e) || extra);
    },
    message: (main: string) => show('ok', main, ''),
    running(states: readonly ChainState[]) {
      node.dataset.tier = 'ok';
      text.textContent = progress(states);
      note.hidden = true;
      stop.hidden = false;
      lanes.hidden = states.length > MAX_LANES;
      if (lanes.hidden) return;
      while (lanes.children.length > states.length) lanes.lastChild?.remove();
      states.forEach((state, chain) => {
        let lane = lanes.children[chain] as HTMLElement | undefined;
        if (!lane) {
          lane = el('i');
          lane.style.setProperty('--lane', `var(--num-chain-${(chain % 8) + 1})`);
          lanes.append(lane);
        }
        // Setting the same class again would restart its animation.
        if (lane.className !== `is-${state}`) lane.className = `is-${state}`;
      });
    },
    /** True while the reader's focus is on Stop, which is about to disappear. */
    get focused() {
      return document.activeElement === stop;
    },
  };
}
