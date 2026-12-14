import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weeklyCutoff, resolveSnapshotCutoff, trimDataAsOf } from '../scripts/snapshot.mjs';

const iso = (value) => new Date(value).toISOString();

test('weeklyCutoff is Sunday 23:59:59 Asia/Shanghai for the Beijing week at the boundary', () => {
  const expected = Date.parse('2026-12-13T15:59:59.000Z');
  assert.equal(weeklyCutoff('2026-12-13T15:59:00.000Z'), expected);
  assert.equal(weeklyCutoff('2026-12-13T15:59:59.000Z'), expected);
  // GitHub can start the minute early or finish after Beijing midnight.
  assert.equal(weeklyCutoff('2026-12-13T15:59:59.500Z'), expected);
  assert.equal(weeklyCutoff('2026-12-13T16:00:00.000Z'), expected);
  assert.equal(weeklyCutoff('2026-12-14T01:30:00.000Z'), expected);
  assert.equal(weeklyCutoff('2026-12-19T12:00:00.000Z'), expected);
});

test('weeklyCutoff moves to the next Sunday after the weekly boundary', () => {
  assert.equal(weeklyCutoff('2026-12-20T15:59:59.000Z'), Date.parse('2026-12-20T15:59:59.000Z'));
  assert.equal(weeklyCutoff('2026-12-21T00:00:00.000Z'), Date.parse('2026-12-20T15:59:59.000Z'));
});

test('resolveSnapshotCutoff defaults to live time and accepts explicit cutoffs', () => {
  assert.equal(resolveSnapshotCutoff({ weekly: false }), null);
  assert.equal(resolveSnapshotCutoff({ weekly: true, now: '2026-12-13T15:59:59Z' }), Date.parse('2026-12-13T15:59:59Z'));
  assert.equal(resolveSnapshotCutoff({ cutoff: '2026-12-13T15:59:59Z' }), Date.parse('2026-12-13T15:59:59Z'));
  assert.throws(() => resolveSnapshotCutoff({ cutoff: 'not-a-time' }), /Invalid SNAPSHOT_CUTOFF/);
});

test('trimDataAsOf removes later records, lifecycle changes and thread events', () => {
  const cutoff = Date.parse('2026-12-13T15:59:59Z');
  const data = {
    org: 'example',
    members: ['alice', 'bob'],
    repos: [{
      name: 'repo',
      direct: [
        { committedAt: '2026-12-13T10:00:00Z', author: { login: 'alice' } },
        { committedAt: '2026-12-14T00:00:00Z', author: { login: 'alice' } },
      ],
      prs: [
        {
          number: 1,
          createdAt: '2026-12-12T00:00:00Z',
          mergedAt: '2026-12-13T10:00:00Z',
          closedAt: null,
          state: 'MERGED',
          reviews: { totalCount: 2, nodes: [
            { submittedAt: '2026-12-12T01:00:00Z', author: { login: 'bob' } },
            { submittedAt: '2026-12-14T01:00:00Z', author: { login: 'bob' } },
          ] },
          comments: { totalCount: 2, nodes: [
            { createdAt: '2026-12-12T02:00:00Z', author: { login: 'bob' } },
            { createdAt: '2026-12-14T02:00:00Z', author: { login: 'bob' } },
          ] },
        },
        {
          number: 2,
          createdAt: '2026-12-14T00:00:00Z',
          mergedAt: null,
          closedAt: '2026-12-14T01:00:00Z',
          state: 'CLOSED',
          closedBy: { login: 'alice' },
          reviews: { totalCount: 0, nodes: [] },
          comments: { totalCount: 0, nodes: [] },
        },
        {
          number: 3,
          createdAt: '2026-12-12T00:00:00Z',
          mergedAt: null,
          closedAt: '2026-12-14T01:00:00Z',
          state: 'CLOSED',
          closedBy: { login: 'alice' },
          reviews: { totalCount: 0, nodes: [] },
          comments: { totalCount: 0, nodes: [] },
        },
      ],
      issues: [
        {
          number: 10,
          createdAt: '2026-12-12T00:00:00Z',
          closedAt: '2026-12-14T01:00:00Z',
          state: 'CLOSED',
          stateReason: 'COMPLETED',
          comments: { totalCount: 2, nodes: [
            { createdAt: '2026-12-12T03:00:00Z', author: { login: 'alice' } },
            { createdAt: '2026-12-14T03:00:00Z', author: { login: 'alice' } },
          ] },
        },
        { number: 11, createdAt: '2026-12-14T00:00:00Z', closedAt: null, state: 'OPEN', comments: { totalCount: 0, nodes: [] } },
      ],
    }],
  };

  const trimmed = trimDataAsOf(data, cutoff);
  const repo = trimmed.repos[0];
  assert.deepEqual(repo.direct.map((x) => x.committedAt), ['2026-12-13T10:00:00Z']);
  assert.deepEqual(repo.prs.map((x) => x.number), [1, 3]);

  const merged = repo.prs[0];
  assert.equal(merged.state, 'MERGED');
  assert.equal(merged.reviews.nodes.length, 1);
  assert.equal(merged.reviews.totalCount, 1);
  assert.equal(merged.comments.nodes.length, 1);
  assert.equal(merged.comments.totalCount, 1);

  const closedLater = repo.prs[1];
  assert.equal(closedLater.state, 'OPEN');
  assert.equal(closedLater.closedAt, null);
  assert.equal(Object.hasOwn(closedLater, 'closedBy'), false);

  assert.deepEqual(repo.issues.map((x) => x.number), [10]);
  const issue = repo.issues[0];
  assert.equal(issue.state, 'OPEN');
  assert.equal(issue.closedAt, null);
  assert.equal(issue.stateReason, null);
  assert.equal(issue.comments.nodes.length, 1);
  assert.equal(issue.comments.totalCount, 1);

  // Trimming must not mutate the cached raw input.
  assert.equal(data.repos[0].prs.length, 3);
  assert.equal(data.repos[0].prs[2].state, 'CLOSED');
  assert.equal(iso(data.repos[0].prs[0].reviews.nodes[1].submittedAt), '2026-12-14T01:00:00.000Z');
});

test('trimDataAsOf preserves a truncated thread total for the engine warning', () => {
  const cutoff = Date.parse('2026-12-13T15:59:59Z');
  const data = { repos: [{ prs: [{
    number: 1,
    createdAt: '2026-12-12T00:00:00Z',
    reviews: { totalCount: 25, nodes: [
      { submittedAt: '2026-12-12T01:00:00Z' },
      { submittedAt: '2026-12-14T01:00:00Z' },
    ] },
    comments: { totalCount: 0, nodes: [] },
  }], issues: [], direct: [] }] };
  const pr = trimDataAsOf(data, cutoff).repos[0].prs[0];
  assert.equal(pr.reviews.nodes.length, 1);
  assert.equal(pr.reviews.totalCount, 25);
});
