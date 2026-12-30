/** The line under the commands. It shows the size of the next run, or the chains of this one. */
import { el } from './dom.ts';
import type { ChainEvent } from './pool';
import { advice, assess, describe, progress, type Estimate } from './resources.ts';

/** More lanes than this are too thin to tell apart, so only the counts are shown. */
const MAX_LANES = 64;

/** Screen readers read every update to the end, so progress is announced only this often. */
const ANNOUNCE_MS = 2000;

/** `live` is the status region for screen readers. It holds the same news as the strip, but less often. */
export function runStrip(node: HTMLElement, live: HTMLElement, onStop: () => void) {
  const text = el('span', 'num-pg-run-text');
  const note = el('span', 'num-pg-run-note');
  const lanes = el('span', 'num-pg-lanes');
  lanes.setAttribute('aria-hidden', 'true');
  const stop = el('button', '', 'Stop');
  stop.type = 'button';
  stop.addEventListener('click', onStop);
  node.replaceChildren(text, note, lanes, stop);

  let news = '';
  let quiet: ReturnType<typeof setTimeout> | null = null;
  /** Says it now, or once the last announcement has had its time. Only the newest text is kept. */
  const announce = (next: string, urgent = false) => {
    news = next;
    if (quiet !== null && !urgent) return;
    if (quiet !== null) clearTimeout(quiet);
    quiet = null;
    if (live.textContent === news) return;
    live.textContent = news;
    // Silence needs no time to be read.
    if (news === '') return;
    quiet = setTimeout(() => {
      quiet = null;
      announce(news);
    }, ANNOUNCE_MS);
  };

  const show = (tier: string, main: string, aside: string) => {
    node.dataset.tier = tier;
    text.textContent = main;
    note.textContent = aside;
    note.hidden = !aside;
    lanes.hidden = true;
    stop.hidden = true;
    // The size changes with every key, so only a warning is worth hearing.
    announce(aside, aside !== '');
  };
  show('ok', '', '');

  return {
    estimate(e: Estimate, workers: number, wallMs: number | null, extra = '') {
      const { tier } = assess(e, workers);
      show(tier, describe(e, wallMs), advice(tier) || extra);
    },
    message: (main: string) => show('ok', main, ''),
    /** Clears the lanes for a run of `chains`. */
    begin(chains: number) {
      show('ok', 'Starting chains', '');
      announce('Sampling started', true);
      stop.hidden = false;
      lanes.hidden = chains > MAX_LANES;
      lanes.replaceChildren(
        ...Array.from({ length: lanes.hidden ? 0 : chains }, (_, chain) => {
          const lane = el('i', 'is-queued');
          lane.style.setProperty('--lane', `var(--num-chain-${(chain % 8) + 1})`);
          return lane;
        }),
      );
    },
    update({ index, state, tally }: ChainEvent) {
      text.textContent = progress(tally);
      announce(text.textContent);
      const lane = lanes.children[index];
      if (lane) lane.className = `is-${state}`;
    },
    /** True while the reader's focus is on Stop, which is about to disappear. */
    get focused() {
      return document.activeElement === stop;
    },
  };
}
