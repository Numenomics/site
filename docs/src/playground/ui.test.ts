import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { Window } from 'happy-dom';
import { checksNews, checksPending, type Checks } from './checks.ts';
import { dataImport } from './dataimport.ts';
import { summary, summaryNeedsCare, type Run } from './inspect.ts';
import { el } from './dom.ts';
import { chainTally } from './pool.ts';
import type { Estimate } from './resources.ts';
import { runStrip } from './runstrip.ts';
import type { TableImport } from './tabular.ts';

const page = globalThis as unknown as Record<string, unknown>;
let window: Window;

beforeEach(() => {
  window = new Window();
  page.document = window.document;
  // happy-dom has no `Option` constructor.
  page.Option = function (text: string, value: string, _: boolean, selected: boolean) {
    const option = document.createElement('option');
    Object.assign(option, { textContent: text, value, selected });
    return option;
  };
});
afterEach(async () => {
  delete page.document;
  delete page.Option;
  await window.happyDOM.close();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((a, b) => ([resolve, reject] = [a, b]));
  return { promise, resolve, reject };
}

const table = (more: Partial<TableImport> = {}): TableImport => ({
  data_json: '{"y":[1]}',
  dims: { Obs: 1 },
  dim_encodings: {},
  group_encodings: {},
  warnings: [],
  n_rows: 1,
  ...more,
});

/** An importer whose file reads and parses finish when the test says so. */
function importer() {
  const applied: unknown[] = [];
  const parses: ReturnType<typeof deferred<TableImport>>[] = [];
  const input = document.createElement('input');
  const report = document.createElement('div');
  const control = dataImport(document.createElement('div'), input, report, {
    parse() {
      parses.push(deferred<TableImport>());
      return parses.at(-1)!.promise;
    },
    apply(data) {
      applied.push(data);
      return () => {};
    },
  });
  const choose = (name: string, text: string | Promise<string>) => {
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [{ name, text: async () => text }],
    });
    input.dispatchEvent(new window.Event('change') as unknown as Event);
  };
  return { applied, parses, report, control, choose };
}

type Control = ReturnType<typeof importer>['control'];
const changes: [string, (control: Control) => void][] = [
  ['a project or example opens', (c) => c.cancel()],
  ['a saved project with labels is restored', (c) => c.remember({ dims: { G: ['a'] }, variables: { g: ['a'] } })],
  ['a project without labels is restored', (c) => c.remember(undefined)],
  ['the reader edits the data', (c) => c.edited('data')],
  ['the reader edits the model', (c) => c.edited('model')],
];

for (const [what, change] of changes) {
  test(`a late import is dropped after ${what}`, async () => {
    // While the file is read.
    for (const name of ['slow.json', 'slow.csv']) {
      const { applied, parses, control, choose } = importer();
      const text = deferred<string>();
      choose(name, text.promise);
      change(control);
      text.resolve('{"y":[1]}');
      await settle();
      parses[0]?.resolve(table());
      await settle();
      assert.deepEqual(applied, []);
    }
    // While the compiler parses it, whether that works or not.
    for (const finish of ['resolve', 'reject'] as const) {
      const { applied, parses, report, control, choose } = importer();
      choose('slow.csv', 'y');
      await settle();
      change(control);
      const shown = report.textContent;
      if (finish === 'resolve') parses[0].resolve(table());
      else parses[0].reject(new Error('late failure'));
      await settle();
      assert.deepEqual(applied, []);
      assert.equal(report.textContent, shown);
    }
  });
}

test('an import that nothing interrupts is applied, and an edit then removes Undo', async () => {
  const { applied, parses, report, control, choose } = importer();
  choose('a.csv', 'y');
  await settle();
  parses[0].resolve(table());
  await settle();
  assert.deepEqual(applied, [{ y: [1] }]);
  assert.match(report.textContent!, /Undo import/);
  control.edited('data');
  assert.equal(report.hidden, true);
});

test('an edit during an import says that the file was not used', () => {
  const { report, control, choose } = importer();
  choose('a.csv', new Promise(() => {}));
  control.edited('data');
  assert.match(report.textContent!, /a\.csv was not imported/);
  // Format and Stan conversion report an edit when they start and again when they end.
  control.edited('model');
  assert.match(report.textContent!, /a\.csv was not imported/);
});

test('a column can still be chosen after the model is corrected', async () => {
  const { applied, parses, report, control, choose } = importer();
  choose('a.csv', 'z');
  await settle();
  parses[0].reject(
    new Error('missing required column `y` for model data declaration `y: real[Obs]` (available columns: ["z"])'),
  );
  await settle();
  control.edited('model');
  const select = report.querySelector('select')!;
  select.value = 'z';
  select.dispatchEvent(new window.Event('change') as unknown as Event);
  parses[1].resolve(table());
  await settle();
  assert.equal(applied.length, 1);
});

test('variables that share labels are shown together, as text', async () => {
  const { parses, report, choose } = importer();
  const labels = ['<img src=x>', 'B', 'C'];
  choose('games.csv', 'x');
  await settle();
  parses[0].resolve(
    table({
      dims: { Obs: 9, Team: 3 },
      dim_encodings: { Team: labels },
      group_encodings: { away_team: labels, home_team: labels },
    }),
  );
  await settle();
  const [team, obs] = [...report.querySelectorAll('.num-pg-dims li')].map((li) => li.textContent);
  assert.equal(team, 'away_team, home_team → Team 3<img src=x>→0, B→1, C→2');
  assert.equal(obs, 'Obs 9');
  assert.equal(report.querySelector('img'), null);
});

const estimate: Estimate = {
  model_hash: 'h',
  param_count: 1,
  reduced_dim: 1,
  n_chains: 3,
  n_draws: 10,
  warmup: 10,
  draw_buffer_bytes: 240,
  arrow_bundle_bytes_est: 0,
  within_safe_bounds: true,
  warning_tier: 'ok',
};

test('the strip announces warnings at once and progress at a slow pace', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const live = document.createElement('div');
  const node = document.createElement('div');
  const strip = runStrip(node, live, () => {});
  strip.estimate(estimate, 2, null);
  assert.equal(live.textContent, '', 'a normal size is not read out for every key');
  strip.estimate({ ...estimate, warning_tier: 'high' }, 2, null);
  assert.match(live.textContent!, /large run/);
  t.mock.timers.tick(2000);

  strip.begin(3);
  assert.equal(live.textContent, 'Sampling started');
  const { tally, move } = chainTally(3);
  move('queued', 'running');
  strip.update({ index: 0, state: 'running', tally });
  move('running', 'done');
  strip.update({ index: 0, state: 'done', tally });
  assert.match(node.textContent!, /Chain 1\/3 done/);
  assert.equal(live.textContent, 'Sampling started');
  assert.deepEqual(
    [...node.querySelectorAll('i')].map((i) => i.className),
    ['is-done', 'is-queued', 'is-queued'],
  );
  t.mock.timers.tick(2000);
  assert.equal(live.textContent, 'Chain 1/3 done · 0/3 running · 2 queued');
  // The end of the run must not leave old progress behind.
  strip.estimate(estimate, 2, null);
  t.mock.timers.tick(2000);
  assert.equal(live.textContent, '');
});

test('the summary counts transitions that stopped at the maximum tree depth', () => {
  const run = (sampler: string, hits: number | null) =>
    ({
      sampler, orig_dim: 1, reduced_dim: 1, total_params: 0, certificates_verified: 1, chains: 2,
      draws: 100, divergences: 0, max_treedepth_hits: hits, summaries: [], wall_ms: 5,
      per_chain: [hits && 0, hits].map((max_treedepth_hits, chain_index) => ({
        chain_index, max_treedepth_hits, divergences: 0, n_evals: 9, wall_ms: 5, step_size: 1, e_bfmi: 1,
      })),
    }) as unknown as Run;
  const text = (r: Run) => el('div', '', ...summary(r)).textContent!;

  for (const sampler of ['nuts', 'cascade']) {
    assert.ok(summaryNeedsCare(run(sampler, 1200)));
    // The page groups digits as the reader's locale does.
    const many = (1200).toLocaleString();
    assert.ok(text(run(sampler, 1200)).includes(`Max tree depth hits${many}`));
    assert.ok(text(run(sampler, 1200)).includes(`${many} transitions stopped at the maximum tree depth`));
    assert.match(text(run(sampler, 1)), /1 transition stopped/);
    assert.ok(!summaryNeedsCare(run(sampler, 0)));
    assert.match(text(run(sampler, 0)), /Max tree depth hits0/);
    assert.doesNotMatch(text(run(sampler, 0)), /Check this run/);
  }
  // MAMS builds no trees, so its zero says nothing. Old builds of the compiler report null.
  const unknown: [Run, RegExp][] = [
    [run('mams', 0), /MAMS does not build trees/],
    [run('nuts', null), /this build of the compiler does not count them/],
  ];
  for (const [r, reason] of unknown) {
    assert.ok(!summaryNeedsCare(r));
    assert.match(text(r), /Max tree depth hits—/);
    const dashes = [...el('div', '', ...summary(r)).querySelectorAll('[role="img"]')];
    // The count of the run, and one for each of the two chains.
    const inTable = dashes.map((d) => d.parentElement!.tagName);
    assert.deepEqual(inTable, ['DD', 'TD', 'TD']);
    for (const dash of dashes) {
      assert.equal(dash.textContent, '—');
      assert.match(dash.getAttribute('aria-label')!, reason);
      assert.equal(dash.getAttribute('title'), dash.getAttribute('aria-label'));
    }
  }
});

test('predictive checks offer only an action that can help', () => {
  const press = (checks: Checks) => {
    const pressed: string[] = [];
    const nodes = checksPending(checks, {
      stop: () => pressed.push('stop'),
      compute: () => pressed.push('compute'),
      reload: () => pressed.push('reload'),
    });
    const buttons = [...el('div', '', ...nodes!).querySelectorAll('button')];
    for (const button of buttons) button.click();
    return [buttons.map((b) => b.textContent), pressed];
  };
  assert.equal(checksPending('done', { stop() {}, compute() {}, reload() {} }), null);
  assert.deepEqual(press('running'), [['Stop checks'], ['stop']]);
  assert.deepEqual(press('stopped'), [['Compute checks'], ['compute']]);
  assert.deepEqual(press({ failed: 'out of memory' }), [['Compute checks'], ['compute']]);
  // Trying again with the same build can never work.
  assert.deepEqual(press('unsupported'), [['Reload page'], ['reload']]);

  const states: Checks[] = ['done', 'running', 'stopped', 'unsupported', { failed: 'out of memory' }];
  assert.equal(new Set(states.map(checksNews)).size, states.length);
  assert.match(checksNews({ failed: 'out of memory' }), /out of memory/);
});
