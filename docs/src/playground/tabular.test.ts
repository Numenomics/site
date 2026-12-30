import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeLabels, explainRejection, labelGroups, readDataFile } from './tabular.ts';

const file = (name: string, text: string) => ({ name, text: async () => text });

test('reads tables as text and JSON as an object', async () => {
  assert.deepEqual(await readDataFile(file('a.CSV', 'x\n1')), { kind: 'table', text: 'x\n1' });
  assert.deepEqual(await readDataFile(file('a.b.tsv', 'x')), { kind: 'table', text: 'x' });
  assert.deepEqual(await readDataFile(file('a.json', '{"y":[1]}')), { kind: 'json', data: { y: [1] } });
  await assert.rejects(readDataFile(file('a.json', '[1]')), /one JSON object/);
  await assert.rejects(readDataFile(file('a.json', '{')), /not valid JSON/);
  await assert.rejects(readDataFile(file('a.xlsx', '')), /not a CSV, TSV, or JSON/);
});

// The reasons below are copied from the compiler.
test('text in a real column explains contrast coding', () => {
  const { title, body } = explainRejection(
    'cannot auto-encode string/categorical value `north` at row 4, column `region` bound to `region: real[Obs]`: statistical contrast coding (dummy, one-hot, effect, or Helmert coding) must stay explicit (matching Stan); automatic label encoding is strictly restricted to hierarchical group IDs declared as `index[Group][Obs]`',
  );
  assert.equal(title, 'Column region has text, but the model declares region: real[Obs]');
  assert.match(body[0], /Row 4 is “north”.*As in Stan/);
  assert.match(body[1], /index\[Group\]\[Obs\]/);
});

test('a missing column offers the columns of the file', () => {
  const { unmatched } = explainRejection(
    'missing required column `school` for model data declaration `school: index[School][Obs]` (available columns: ["sch", "a \\"b\\""])',
  );
  assert.deepEqual(unmatched, {
    variable: 'school',
    type: 'index[School][Obs]',
    columns: ['sch', 'a "b"'],
  });
});

test('other reasons stay readable', () => {
  assert.equal(
    explainRejection('missing or non-finite value `` at row 3, column `y`').title,
    'Row 3 has no value in column y',
  );
  assert.deepEqual(explainRejection('unclosed quote').body, ['Unclosed quote.']);
});

test('long label lists are cut, but never to save one label', () => {
  assert.equal(describeLabels(['A', 'B']), 'A→0, B→1');
  const labels = [...'ABCDEFGHIJ'];
  assert.equal(describeLabels(labels.slice(0, 7)), 'A→0, B→1, C→2, D→3, E→4, F→5, G→6');
  assert.equal(describeLabels(labels), 'A→0, B→1, C→2, D→3, E→4, F→5, … 4 more');
});

test('variables are matched to the dimension whose labels they have', () => {
  const teams = ['A', 'B', 'C'];
  assert.deepEqual(
    labelGroups({
      dims: { Team: teams, Venue: ['X', 'Y'] },
      variables: { home_team: teams, away_team: teams, venue: ['X', 'Y'] },
    }),
    [
      { dim: 'Team', variables: ['home_team', 'away_team'], labels: teams },
      { dim: 'Venue', variables: ['venue'], labels: ['X', 'Y'] },
    ],
  );
  // Equal labels do not say which variable belongs to which dimension, so none is claimed.
  assert.deepEqual(labelGroups({ dims: { P: ['a'], Q: ['a'] }, variables: { p: ['a'], q: ['a'] } }), [
    { dim: 'P', variables: [], labels: ['a'] },
    { dim: 'Q', variables: [], labels: ['a'] },
    { dim: null, variables: ['p', 'q'], labels: ['a'] },
  ]);
});
