import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const { RULES, computeBoard, weeklyScore } = vm.runInNewContext(
  `${fs.readFileSync(new URL('../engine.js', import.meta.url), 'utf8')}\n;({ RULES, computeBoard, weeklyScore })`,
);
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);

// Independent-curve scoring fixtures.
const TIME = '2026-11-03T00:00:00Z';
const author = { login: 'contributor', __typename: 'User' };
const empty = () => ({ totalCount: 0, nodes: [] });
function scorePr(number, time = TIME, model = '') {
  return {
    number, author, createdAt: time, mergedAt: time, closedAt: time,
    additions: 999, deletions: 0, reviews: empty(), comments: empty(),
    commits: { totalCount: 1, nodes: [{ commit: { authors: { nodes: [{ name: model }] } } }] },
  };
}
function scoreIssue(number, time = TIME) {
  return { number, author, createdAt: time, stateReason: null, comments: empty() };
}
function scorePerson(prs, issues = [], now = Date.parse(TIME)) {
  return computeBoard({ org: 'example', members: [], repos: [{ name: 'project', prs, issues }] }, RULES, now).people[0];
}

test('independent curves match the agreed examples and handle empty categories', () => {
  const cases = [[0, 0, 0], [20, 0, 12], [0, 10, 5], [10, 10, 12.5], [20, 10, 17],
    [20, 100, 12 + 100 / 11], [40, 10, 120 / 7 + 5], [40, 100, 120 / 7 + 100 / 11]];
  for (const [p, c, expected] of cases) close(weeklyScore(p, 0, c).bonus, expected);
});

test('more PRs or collaborations increase totals with diminishing returns and separate bounds', () => {
  for (const field of ['pr', 'collab']) {
    let previous = weeklyScore(field === 'pr' ? 0 : 20, 0, field === 'collab' ? 0 : 10);
    let previousGain = Infinity;
    for (let n = 1; n <= 200; n++) {
      const score = weeklyScore(field === 'pr' ? n : 20, 0, field === 'collab' ? n : 10);
      const gain = score.bonus - previous.bonus;
      assert.ok(gain > 0 && gain < previousGain);
      close(score[field === 'pr' ? 'collab' : 'pr'], previous[field === 'pr' ? 'collab' : 'pr']);
      assert.ok(score.pr + score.model < 30 && score.collab < 10 && score.bonus < 40);
      previous = score;
      previousGain = gain;
    }
  }
});

test('computeBoard no longer dilutes six merged PRs when collaboration increases', () => {
  const prs = Array.from({ length: 6 }, (_, i) => scorePr(i + 1));
  const before = scorePerson(prs);
  const after = scorePerson(prs, Array.from({ length: 46 }, (_, i) => scoreIssue(i + 1)));
  assert.equal(after.merged, 6);
  assert.equal(after.collab, 46);
  close(before.bonusPr, 30 * 11.4 / 41.4);
  close(after.bonusPr, before.bonusPr);
  close(after.bonusCollab, 460 / 56);
  assert.ok(after.bonus > before.bonus);
  const more = scorePerson([...prs, scorePr(7)], Array.from({ length: 46 }, (_, i) => scoreIssue(i + 1)));
  assert.ok(more.bonus > after.bonus);
  close(more.bonusCollab, after.bonusCollab);
});

test('positive and negative model adjustments stay in the PR curve and reconcile with the total', () => {
  const weightOf = (key) => RULES.models.find((m) => m.key === key).weight;
  const opus = weightOf('opus');
  const trae = weightOf('trae');
  for (const [model, weight] of [['Claude Opus', opus], ['TRAE', trae], ['', 1]]) {
    const p = scorePerson([scorePr(1, TIME, model)], [scoreIssue(1)]);
    close(p.bonusPr + p.bonusModel, 30 * (1.9 * weight) / (30 + 1.9 * weight));
    close(p.bonusModel, p.bonusPr * (weight - 1));
    close(p.bonus, p.bonusPr + p.bonusModel + p.bonusCollab);
    close([...p.weekly.values()][0], p.bonus);
  }
  const mixed = scorePerson([scorePr(1, TIME, 'Claude Opus'), scorePr(2, TIME, 'TRAE')]);
  close(mixed.bonus, 30 * (1.9 * (opus + trae)) / (30 + 1.9 * (opus + trae)));
});

// 每个署名单独成一个合入 PR，返回识别出的模型档位
function modelKeyOf(name) {
  const board = computeBoard({ org: 'example', members: [], repos: [{ name: 'project', prs: [scorePr(1, TIME, name)], issues: [] }] }, RULES, Date.parse(TIME));
  const label = board.summary.models[0].label;
  return { key: [...RULES.models, RULES.modelNone].find((m) => m.label === label).key, ai: board.summary.mergedAi };
}

test('AI signatures from Claude Code, Codex, Cursor and TRAE are recognized', () => {
  const cases = [
    ['Claude', 'claude'], ['Claude Code', 'claude'], ['claude[bot]', 'claude'],
    ['Claude Opus 5.5', 'opus'], ['Claude Opus 5.5 (1M context)', 'opus'], ['Claude Opus', 'opus'], ['claude-opus-4-7', 'opus'],
    ['Alex Chen (Claude Opus 5.5)', 'opus'],
    ['Agent (persona/opus5.5)', 'opus'], ['persona/opus5.5', 'opus'], ['opus5.5', 'opus'],
    ['Agent (persona/sonnet5)', 'sonnet'], ['tool/fable4.2', 'fable'],
    ['Claude Fable 5.1', 'fable'], ['Claude Sonnet 5.5', 'sonnet'], ['Claude Haiku 5.5', 'haiku'],
    ['Codex', 'gpt'], ['GPT-6 (Codex)', 'gpt'], ['Codex (GPT-6-Astra)', 'gptTop'], ['GPT-6.1 Sol', 'gptSol'],
    ['Gemini', 'gemini'], ['Gemini 2.5 Flash', 'gemini'], ['Gemini CLI', 'gemini'], ['Gemini 3 Pro', 'geminiPro'],
    ['DeepSeek R1', 'deepseekPro'], ['Cursor', 'cursor'], ['Cursor Agent', 'cursor'], ['TRAE CLI', 'trae'], ['TRAE', 'trae'],
  ];
  for (const [name, key] of cases) assert.deepEqual(modelKeyOf(name), { key, ai: 1 }, name);
});

test('human names containing model words are not counted as AI', () => {
  for (const name of ['Claude Dupont', 'Jean-Claude Van', 'Claude Sonnet Smith', 'Sonnet Smith', 'Opus Dei', 'Haiku Tanaka',
    'Fable Lee', 'Gemini Moreau', 'Trae Young', 'Cursor Smith']) {
    assert.deepEqual(modelKeyOf(name), { key: 'none', ai: 0 }, name);
  }
});

test('weeks reset at Monday 00:00 UTC+8 and future actions do not contribute', () => {
  const sunday = '2026-11-08T15:59:59Z';
  const monday = '2026-11-08T16:00:00Z';
  const prs = [scorePr(1, sunday), scorePr(2, monday)];
  const issues = [scoreIssue(1, sunday), scoreIssue(2, monday)];
  const before = scorePerson(prs, issues, Date.parse(sunday));
  const after = scorePerson(prs, issues, Date.parse(monday));
  const oneWeek = 30 * 1.9 / 31.9 + 10 / 11;
  close(before.bonus, oneWeek);
  close(after.bonus, 2 * oneWeek);
  assert.equal(after.weekly.size, 2);
  for (const [, value] of after.weekly) close(value, oneWeek);
});

test('repeated comments on one thread still count as one collaboration', () => {
  const thread = scoreIssue(1);
  thread.author = { login: 'other', __typename: 'User' };
  thread.comments = { totalCount: 2, nodes: [{ author, createdAt: TIME }, { author, createdAt: TIME }] };
  const p = scorePerson([scorePr(1)], [thread]);
  assert.equal(p.collab, 1);
  close(p.bonusCollab, 10 / 11);
});

test('curve budgets come from the supplied rules', () => {
  const rules = { ...RULES, weeklyScoreCaps: { pr: 20, collab: 5 } };
  const score = weeklyScore(20, 0, 5, rules);
  close(score.pr, 10);
  close(score.collab, 2.5);
});

// Repeated collaboration activity fixtures (credit remains deduplicated).
const FIRST = '2026-08-01T12:00:00Z';
const LATEST = '2026-11-04T10:00:00Z';
const NOW = Date.parse('2026-11-04T12:00:00Z');
const FUTURE = '2026-11-05T12:00:00Z';
const activityAuthor = { login: 'author', __typename: 'User' };
const collaborator = { login: 'collaborator', __typename: 'User' };
const comment = (createdAt, actor = collaborator) => ({ author: actor, createdAt });
const review = (submittedAt, actor = collaborator) => ({ author: actor, submittedAt });
const connection = (nodes) => ({ totalCount: nodes.length, nodes });
const activityPr = ({ reviews = [], comments = [], mergedAt = null, mergedBy = null } = {}) => ({
  number: 1, author: activityAuthor, createdAt: FIRST, mergedAt, mergedBy, closedAt: null,
  additions: 1, deletions: 0, commits: { totalCount: 1, nodes: [] },
  reviews: connection(reviews), comments: connection(comments),
});
const activityIssue = (comments) => ({
  number: 1, author: activityAuthor, createdAt: FIRST, stateReason: null, comments: connection(comments),
});
const activityData = ({ prs = [], issues = [] }) => ({
  org: 'example', members: ['author', 'collaborator'], repos: [{ name: 'project', prs, issues }],
});
const collabBonus = weeklyScore(0, 0, RULES.score.collab).bonus;
// 下面两条用例的时间在 RULES.newbie.since 之前，只测首次贡献起算的考核期，关掉补考
const NO_SINCE = { ...RULES, newbie: { ...RULES.newbie, since: null } };

test('a comment-only thread on another person’s PR uses the configured weight', () => {
  assert.equal(RULES.score.prCommentWeight, 0.2);
  for (const rules of [RULES, { ...RULES, score: { ...RULES.score, collab: 2, prCommentWeight: 0.4 } }]) {
    const board = computeBoard(activityData({ prs: [activityPr({ comments: [comment(FIRST)] })] }), rules, NOW);
    const p = board.people.find((x) => x.login === collaborator.login);
    const raw = rules.score.collab * rules.score.prCommentWeight;
    close(p.bonusCollab, rules.weeklyScoreCaps.collab * raw / (rules.weeklyScoreCaps.collab + raw));
    assert.equal(p.collab, 1);
    assert.equal(p.prCommentOnly, 1);
    assert.equal(p.bonusPr, 0);
    assert.equal(p.weeklyDetail.length, 1);
    assert.equal(p.weeklyDetail[0].prCommentOnly, 1);
    assert.equal(p.weeklyDetail[0].collabCount, 1);
    close(p.weeklyDetail[0].rawCollab, raw);
    close(p.weeklyDetail[0].collab, p.bonusCollab);
  }
});

for (const scenario of [
  { name: 'review inserted before comments', reviews: [review(FUTURE)], comments: [comment(FIRST)] },
  { name: 'merge inserted after comments', mergedAt: FUTURE, mergedBy: collaborator, comments: [comment(FIRST)] },
]) {
  test(`future PR collaboration does not upgrade historical comments: ${scenario.name}`, () => {
    const data = activityData({ prs: [activityPr(scenario)] });
    const before = computeBoard(data, RULES, NOW).people.find((p) => p.login === collaborator.login);
    const after = computeBoard(data, RULES, Date.parse(FUTURE)).people.find((p) => p.login === collaborator.login);
    const commentBonus = weeklyScore(0, 0, RULES.score.collab * RULES.score.prCommentWeight).bonus;
    assert.equal(before.collab, 1);
    assert.equal(before.prCommentOnly, 1);
    assert.equal(before.firstAt, Date.parse(FIRST));
    close(before.bonusCollab, commentBonus);
    assert.equal(before.weekly.size, 1);
    close([...before.weekly.values()][0], commentBonus);
    assert.equal(before.weeklyDetail[0].prCommentOnly, 1);
    assert.equal(before.weeklyDetail[0].collabCount, 1);
    close(before.weeklyDetail[0].rawCollab, RULES.score.collab * RULES.score.prCommentWeight);
    assert.equal(after.collab, 1);
    assert.equal(after.prCommentOnly, 0);
    assert.equal(after.firstAt, Date.parse(FIRST));
    close(after.bonusCollab, collabBonus);
    assert.equal(after.weekly.size, 1);
    close([...after.weekly.values()][0], collabBonus);
    assert.equal(after.weeklyDetail[0].prCommentOnly, 0);
    assert.equal(after.weeklyDetail[0].collabCount, 1);
    assert.equal(after.weeklyDetail[0].week, before.weeklyDetail[0].week);
    close(after.weeklyDetail[0].rawCollab, RULES.score.collab);
  });
}

test('future-only PR comments are excluded from prCommentOnly', () => {
  const data = activityData({ prs: [activityPr({ comments: [comment(FUTURE)] })] });
  const p = computeBoard(data, RULES, NOW).people.find((x) => x.login === collaborator.login);
  assert.equal(p.prCommentOnly, 0);
  assert.equal(p.bonusCollab, 0);
  assert.equal(p.weekly.size, 0);
  assert.equal(p.weeklyDetail.length, 0);
});

test('prCommentOnly counts comment-only threads even when their weight is one', () => {
  const rules = { ...RULES, score: { ...RULES.score, prCommentWeight: 1 } };
  const data = activityData({
    prs: [activityPr({ comments: [comment(FIRST), comment(LATEST)] }),
      { ...activityPr({ reviews: [review(LATEST)], comments: [comment(FIRST)] }), number: 2 },
      { ...activityPr({ mergedAt: LATEST, mergedBy: collaborator, comments: [comment(FIRST)] }), number: 3 }],
    issues: [activityIssue([comment(FIRST)]), { ...activityIssue([]), number: 2, author: collaborator }],
  });
  const p = computeBoard(data, rules, NOW).people.find((x) => x.login === collaborator.login);
  assert.equal(p.collab, 5);
  assert.equal(p.prCommentOnly, 1);
  assert.equal(p.issuesFiled, 1);
  close(p.bonusCollab, weeklyScore(0, 0, 5 * rules.score.collab, rules).bonus);
  assert.equal(p.weeklyDetail[0].prCommentOnly, 1);
  assert.equal(p.weeklyDetail[0].collabCount, 5);
  close(p.weeklyDetail[0].rawCollab, 5 * rules.score.collab);
});

for (const scenario of [
  { name: 'a later review', reviews: [review(LATEST)], comments: [comment(FIRST)] },
  { name: 'a later merge', mergedAt: LATEST, mergedBy: collaborator, comments: [comment(FIRST)] },
  { name: 'an earlier review and later comments', reviews: [review(FIRST)], comments: [comment(LATEST)] },
  { name: 'an earlier merge and later comments', mergedAt: FIRST, mergedBy: collaborator, comments: [comment(LATEST)] },
]) {
  test(`PR collaboration keeps the earliest week and highest weight: ${scenario.name}`, () => {
    const board = computeBoard(activityData({ prs: [activityPr(scenario)] }), RULES, NOW);
    const p = board.people.find((x) => x.login === collaborator.login);
    assert.equal(p.collab, 1);
    assert.equal(p.prCommentOnly, 0);
    assert.equal(p.firstAt, Date.parse(FIRST));
    assert.equal(p.lastAt, Date.parse(LATEST));
    close(p.bonusCollab, collabBonus);
    assert.equal(p.weekly.size, 1);
    close(p.weekly.get(board.weeks[0].start), collabBonus);
    assert.equal(p.weekly.has(board.weeks.at(-1).start), false);
  });
}

test('PR comment weight leaves issue collaboration and PR production unchanged', () => {
  const board = computeBoard(activityData({
    prs: [activityPr({ mergedAt: FIRST, mergedBy: activityAuthor, comments: [comment(FIRST, activityAuthor)] }),
      { ...activityPr(), number: 2 }],
    issues: [activityIssue([comment(FIRST), comment(LATEST)])],
  }), RULES, NOW);
  const owner = board.people.find((p) => p.login === activityAuthor.login);
  const commenter = board.people.find((p) => p.login === collaborator.login);
  for (const p of [owner, commenter]) {
    assert.equal(p.collab, 1);
    assert.equal(p.prCommentOnly, 0);
    close(p.bonusCollab, collabBonus);
  }
  assert.equal(owner.issuesFiled, 1);
  assert.equal(owner.opened, 2);
  assert.equal(owner.merged, 1);
  const raw = 1 + RULES.score.lines * Math.log10(2) + RULES.score.commits;
  close(owner.bonusPr, RULES.weeklyScoreCaps.pr * raw / (RULES.weeklyScoreCaps.pr + raw));
  assert.equal(commenter.bonusPr, 0);
});

for (const scenario of [
  { name: 'PR reviews', prs: [activityPr({ reviews: [review(FIRST), review(LATEST)] })] },
  { name: 'PR comments', prs: [activityPr({ comments: [comment(LATEST), comment(FIRST), comment(LATEST)] })], weight: RULES.score.prCommentWeight, prCommentOnly: 1 },
  { name: 'merging a previously reviewed PR', prs: [activityPr({ reviews: [review(FIRST)], mergedAt: LATEST, mergedBy: collaborator })], currentActive: 2 },
  { name: 'issue comments', issues: [activityIssue([comment(FIRST), comment(LATEST)])] },
]) {
  test(`repeated collaboration updates activity without repeating credit: ${scenario.name}`, () => {
    const board = computeBoard(activityData(scenario), RULES, NOW);
    const person = board.people.find((p) => p.login === collaborator.login);
    const currentWeek = board.weeks.at(-1);
    assert.equal(person.firstAt, Date.parse(FIRST));
    assert.equal(person.lastAt, Date.parse(LATEST));
    assert.equal(person.dormant, false);
    assert.equal(currentWeek.active, scenario.currentActive || 1);
    assert.equal(person.collab, 1);
    assert.equal(person.prCommentOnly, scenario.prCommentOnly || 0);
    assert.equal(person.weeklyDetail.length, 1);
    assert.equal(person.weeklyDetail[0].prCommentOnly, scenario.prCommentOnly || 0);
    assert.equal(person.weeklyDetail[0].collabCount, 1);
    close(person.weeklyDetail[0].rawCollab, RULES.score.collab * (scenario.weight ?? 1));
    close(person.bonus, weeklyScore(0, 0, RULES.score.collab * (scenario.weight ?? 1)).bonus);
    assert.equal(person.weekly.size, 1);
    assert.equal(person.weekly.has(currentWeek.start), false);
    assert.equal(person.activeWeeks, 2);
    assert.equal(person.newbie.activeWeeks, 1); // The repeat is outside the assessment window.
  });
}

test('self, bot, ignored and undated collaboration do not update activity', () => {
  const ignored = { login: 'ignored', __typename: 'User' };
  const bot = { login: 'helper[bot]', __typename: 'Bot' };
  const board = computeBoard(activityData({ prs: [activityPr({
    reviews: [review(FIRST), review(null)],
    comments: [comment(LATEST, activityAuthor), comment(LATEST, bot), comment(LATEST, ignored)],
  })] }), { ...RULES, ignoreLogins: [ignored.login] }, NOW);
  const person = board.people.find((p) => p.login === collaborator.login);
  assert.equal(person.lastAt, Date.parse(FIRST));
  assert.equal(person.dormant, true);
  assert.equal(board.people.find((p) => p.login === activityAuthor.login).lastAt, Date.parse(FIRST));
  assert.equal(board.weeks.at(-1).active, 0);
  assert.equal(board.people.length, 2);
});

test('a repeat in a second week completes the activity requirement without extra credit', () => {
  const second = '2026-08-08T12:00:00Z';
  const own = Array.from({ length: RULES.newbie.merged }, (_, i) => ({
    ...activityPr({ mergedAt: FIRST }), number: i + 2, author: collaborator,
  }));
  const before = computeBoard(activityData({ prs: [...own, activityPr({ reviews: [review(FIRST)] })] }), NO_SINCE, NOW);
  const after = computeBoard(activityData({ prs: [...own, activityPr({ reviews: [review(FIRST), review(second)] })] }), NO_SINCE, NOW);
  const person = after.people.find((p) => p.login === collaborator.login);
  const previous = before.people.find((p) => p.login === collaborator.login);
  assert.equal(previous.newbie.status, 'failed');
  assert.equal(person.newbie.status, 'passed');
  assert.equal(person.newbie.passAt, Date.parse(second));
  assert.equal(person.newbie.activeWeeks, 2);
  assert.equal(person.activeWeeks, 2);
  assert.equal(person.collab, 1);
  assert.equal(person.bonus, previous.bonus);
  assert.deepEqual(person.weekly, previous.weekly);
});

test('filing an issue still counts toward personal and assessment activity weeks', () => {
  const board = computeBoard(activityData({ issues: [activityIssue([])] }), NO_SINCE, NOW);
  const person = board.people.find((p) => p.login === activityAuthor.login);
  assert.equal(person.activeWeeks, 1);
  assert.equal(person.newbie.activeWeeks, 1);
});

// 新手考核起点：看板上线（RULES.newbie.since）前就有贡献、第一次考核期没通过的人，从 since 起再考一次。
const SINCE = Date.parse(RULES.newbie.since);
const at = (days) => new Date(SINCE + days * 86400000).toISOString();
const newbieOf = (prs, now) => scorePerson(prs, [], Date.parse(now)).newbie;
const merges = (times) => times.map((t, i) => scorePr(i + 1, t));

test('newbie: a contributor who failed before the board launched retakes from RULES.newbie.since', () => {
  const nb = newbieOf(merges([at(-60)]), at(4));
  assert.equal(nb.status, 'pending');
  assert.equal(nb.retake, true);
  assert.equal(nb.start, SINCE);
  assert.equal(nb.end, SINCE + RULES.newbie.days * 86400000);
  assert.equal(nb.merged, 0); // 上线前的合入不算进补考期
  const passed = newbieOf(merges([at(-60), at(1), at(2), at(8)]), at(9));
  assert.equal(passed.status, 'passed');
  assert.equal(passed.passAt, Date.parse(at(8)));
  assert.equal(passed.passDay, 9);
  const failed = newbieOf(merges([at(-60), at(1)]), at(RULES.newbie.days + 1));
  assert.equal(failed.status, 'failed');
});

test('newbie: a pass before the board launched is kept', () => {
  const nb = newbieOf(merges([at(-60), at(-59), at(-50)]), at(4));
  assert.equal(nb.status, 'passed');
  assert.equal(nb.retake, false);
  assert.equal(nb.passAt, Date.parse(at(-50)));
});

test('newbie: an assessment window still open at launch keeps its earlier merges', () => {
  // 首次贡献在上线前 10 天，第一次考核期还没结束：上线前的合入照算，在第一次考核期内达标即通过
  const nb = newbieOf(merges([at(-10), at(-9), at(3)]), at(4));
  assert.equal(nb.status, 'passed');
  assert.equal(nb.start, Date.parse(at(-10)));
  const open = newbieOf(merges([at(-10), at(-9)]), at(4));
  assert.equal(open.status, 'pending');
  assert.equal(open.merged, 2);
  assert.equal(open.end, Date.parse(at(20)));
  assert.equal(open.retake, false);
  // 第一次考核期到期没过，换成从 since 起的补考期；上线前的合入不带过去
  const later = newbieOf(merges([at(-10), at(-9)]), at(21));
  assert.equal(later.status, 'pending');
  assert.equal(later.retake, true);
  assert.equal(later.start, SINCE);
  assert.equal(later.merged, 0);
  const retaken = newbieOf(merges([at(-10), at(-9), at(22), at(23), at(29)]), at(29.5));
  assert.equal(retaken.status, 'passed');
  assert.equal(retaken.retake, true);
  assert.equal(retaken.passDay, 30);
});

test('newbie: a first contribution exactly at since takes the normal assessment', () => {
  const nb = newbieOf(merges([at(0), at(1), at(8)]), at(9));
  assert.equal(nb.retake, false);
  assert.equal(nb.start, SINCE);
  assert.equal(nb.status, 'passed');
  const open = newbieOf(merges([at(0)]), at(4));
  assert.equal(open.retake, false);
  assert.equal(open.status, 'pending');
  // 考核期满没过也不补考：since 当刻来的人不算「上线前来的」
  const failed = newbieOf(merges([at(0)]), at(40));
  assert.equal(failed.retake, false);
  assert.equal(failed.status, 'failed');
});

test('newbie: retake activity weeks count only from since', () => {
  // 上线前一周（at(-3)）有动作，补考期只算上线后的周
  const nb = newbieOf(merges([at(-60), at(-3), at(1), at(2)]), at(4));
  assert.equal(nb.retake, true);
  assert.equal(nb.merged, 2);
  assert.equal(nb.activeWeeks, 1);
  const two = newbieOf(merges([at(-60), at(-3), at(1), at(8)]), at(9));
  assert.equal(two.activeWeeks, 2);
  assert.equal(two.status, 'pending'); // 合入 2 个，还差 1 个
});

test('newbie: retake anomaly counts only PRs opened in the retake window', () => {
  const open = (n, t) => ({ ...scorePr(n, t), mergedAt: null, closedAt: null });
  const before = Array.from({ length: RULES.newbie.anomaly.opened }, (_, i) => open(100 + i, at(-50)));
  const nb = newbieOf([...merges([at(-60)]), ...before], at(10));
  assert.equal(nb.retake, true);
  assert.equal(nb.anomaly, false);
  const inside = Array.from({ length: RULES.newbie.anomaly.opened }, (_, i) => open(200 + i, at(1)));
  const flagged = newbieOf([...merges([at(-60)]), ...inside], at(10));
  assert.equal(flagged.retake, true);
  assert.equal(flagged.anomaly, true);
});

test('newbie: before since a failed first window does not switch to the retake window', () => {
  const nb = newbieOf(merges([at(-60)]), at(-5));
  assert.equal(nb.retake, false);
  assert.equal(nb.status, 'failed');
  assert.equal(nb.start, Date.parse(at(-60)));
  assert.equal(nb.daysLeft, 0);
});

test('newbie: contributors who arrive after the launch are unaffected', () => {
  const nb = newbieOf(merges([at(5), at(6), at(13)]), at(14));
  assert.equal(nb.retake, false);
  assert.equal(nb.start, Date.parse(at(5)));
  assert.equal(nb.status, 'passed');
});

test('newbie: since null restores the first-contribution-only assessment', () => {
  const rules = { ...RULES, newbie: { ...RULES.newbie, since: null } };
  const nb = computeBoard({ org: 'example', members: [], repos: [{ name: 'project', prs: merges([at(-60)]), issues: [] }] }, rules, Date.parse(at(4))).people[0].newbie;
  assert.equal(nb.status, 'failed');
  assert.equal(nb.retake, false);
});

test('direct pushes score as one PR per person and repo, credited commit by commit', () => {
  const lastWeek = '2026-10-28T00:00:00Z';
  const thisWeek = '2026-11-04T00:00:00Z';
  const push = (login, committedAt, model = '') => ({
    author: { login, __typename: 'User' }, committedAt, lines: 999,
    commit: { authors: { nodes: [{ name: model }] } },
  });
  const raw = (lines, commits) => 1 + RULES.score.lines * Math.log10(1 + lines) + RULES.score.commits * Math.log2(1 + commits);
  const repo = (direct, prs = [], name = 'project') => ({ name, prs, issues: [], direct });
  const board = (repos) => computeBoard({ org: 'example', members: [], repos }, RULES, Date.parse(thisWeek));

  // A direct push adds PR score but does not count as a merged PR.
  const both = board([repo([push('contributor', thisWeek)], [scorePr(1)])]).people[0];
  close(both.bonusPr, weeklyScore(2 * raw(999, 1), 0, 0).pr);
  assert.equal(both.merged, 1);
  assert.equal(both.opened, 1);
  assert.equal(both.rate, 1);
  assert.equal(both.lines, 999);
  assert.equal(both.commits, 1);
  assert.equal(both.directCommits, 1);

  // All pushes to one repo add up to one PR. Each commit adds its increment in the week it was committed,
  // so a later push leaves earlier weeks and the first contribution unchanged.
  const once = board([repo([push('pusher', lastWeek)])]).people[0];
  const twice = board([repo([push('pusher', thisWeek), push('pusher', lastWeek)])]).people[0];
  close(twice.bonusPr, weeklyScore(raw(999, 1), 0, 0).pr + weeklyScore(raw(1998, 2) - raw(999, 1), 0, 0).pr);
  for (const [week, value] of once.weekly) close(twice.weekly.get(week), value);
  assert.ok(twice.bonus > once.bonus);
  assert.equal(twice.firstAt, Date.parse(lastWeek));
  assert.equal(twice.activeWeeks, 2);
  assert.equal(twice.directCommits, 2);

  // Each repo counts as a separate PR.
  const twoRepos = board([repo([push('pusher', thisWeek)]), repo([push('pusher', thisWeek)], [], 'other')]).people[0];
  close(twoRepos.bonusPr, weeklyScore(2 * raw(999, 1), 0, 0).pr);

  // Someone with only direct pushes is listed, but nothing counts as merged.
  const only = board([repo([push('pusher', thisWeek, 'Claude Opus')])]).people[0];
  assert.equal(only.login, 'pusher');
  assert.equal(only.merged, 0);
  assert.ok(only.bonusModel > 0);
  assert.notEqual(only.newbie.status, 'passed');

  // Direct pushes by bots and ignored automation accounts are not counted.
  assert.equal(board([repo([push('github-actions[bot]', thisWeek), push('codex', thisWeek)])]).people.length, 0);
});

test('weeklyDetail reconciles scores and splits PRs, pushes, styles, models and collaboration by week', () => {
  const sunday = '2026-11-01T15:59:59Z';
  const monday = '2026-11-01T16:00:00Z';
  const later = '2026-11-08T16:00:00Z';
  const future = '2026-11-15T16:00:00Z';
  const raw = (lines, commits) => 1 + RULES.score.lines * Math.log10(1 + lines) + RULES.score.commits * Math.log2(1 + commits);
  const opus = RULES.models.find((m) => m.key === 'opus');
  const gpt = RULES.models.find((m) => m.key === 'gpt');
  const trae = RULES.models.find((m) => m.key === 'trae');
  const styled = {
    ...scorePr(1, sunday, 'Claude Opus'), additions: 50, deletions: 50,
    commits: { totalCount: 2, nodes: [{ commit: { authors: { nodes: [{ name: 'Codex' }, { name: 'Claude Opus' }] } } }] },
    files: { nodes: [{ path: 'existing.css', additions: 50, deletions: 50, changeType: 'MODIFIED' }] },
  };
  const penalty = scorePr(2, monday, 'Claude Opus');
  penalty.createdAt = sunday; // 按合入周统计，而不是打开周。
  penalty.commits.nodes[0].commit.authors.nodes.push({ name: 'TRAE CLI' });
  const push = (committedAt, lines, model) => ({ author, committedAt, lines, commit: { authors: { nodes: [{ name: model }] } } });
  const own = (number, time, stateReason = null) => ({ ...scoreIssue(number, time), stateReason });
  const otherIssue = {
    ...scoreIssue(10, sunday), author: activityAuthor,
    comments: connection([comment(later, author), comment(monday, author), comment(sunday, author)]),
  };
  const otherPr = {
    ...scorePr(10, future), author: activityAuthor, createdAt: sunday, mergedBy: author,
    reviews: connection([review(monday, author)]), comments: connection([comment(later, author)]),
  };
  const commentOnly = (number, time) => ({
    ...activityPr({ comments: [comment(time, author), comment(time, author), comment(later, author)] }), number,
  });
  const open = { ...scorePr(20, later), mergedAt: null, closedAt: null };
  const closed = { ...scorePr(21, later), mergedAt: null, closedBy: activityAuthor };
  const selfIssue = own(1, sunday);
  selfIssue.comments = connection([comment(later, author)]);
  const data = { org: 'example', members: [], repos: [
    {
      name: 'project', prs: [penalty, styled, scorePr(3, sunday), scorePr(4, sunday, 'Codex'), open, closed, otherPr, scorePr(5, future),
        commentOnly(11, sunday), commentOnly(12, monday), { ...activityPr({ comments: [comment(future, author)] }), number: 13 }],
      direct: [push(future, 1000, 'TRAE CLI'), push(monday, 100, 'Codex'), push(sunday, 999, 'Claude Opus')],
      issues: [otherIssue, selfIssue, own(2, monday), own(3, monday), own(4, later, 'NOT_PLANNED'), own(5, later, 'DUPLICATE'), own(6, future)],
    },
    { name: 'another-project', prs: [], issues: [], direct: [push(sunday, 10, '')] },
  ] };
  const p = computeBoard(data, RULES, Date.parse(later)).people.find((p) => p.login === author.login);
  const details = p.weeklyDetail;
  const weeks = [Date.parse('2026-10-25T16:00:00Z'), Date.parse(monday)];
  assert.deepEqual(Array.from(details, (d) => d.week), weeks);
  assert.deepEqual(Array.from(details, (d) => d.week), [...p.weekly.keys()]);

  const firstRaw = raw(100, 2) / 2 + 3 * raw(999, 1) + raw(10, 1);
  const firstModel = (raw(100, 2) / 2 + raw(999, 1)) * (opus.weight - 1) + raw(999, 1) * (gpt.weight - 1);
  const directIncrement = raw(1099, 2) - raw(999, 1);
  const expected = [
    {
      rawPr: firstRaw, rawModel: firstModel, rawCollab: (2 + RULES.score.prCommentWeight) * RULES.score.collab,
      merged: 3, lines: 2098, commits: 4, direct: 2, directLines: 1009,
      stylePrs: 1, styleCut: raw(100, 2) / 2, collabCount: 3, prCommentOnly: 1, issuesFiled: 1,
      models: [{ label: opus.label, count: 2 }, { label: RULES.modelNone.label, count: 2 }, { label: gpt.label, count: 1 }],
    },
    {
      rawPr: raw(999, 1) + directIncrement,
      rawModel: raw(999, 1) * (trae.weight - 1) + directIncrement * (gpt.weight - 1),
      rawCollab: (3 + RULES.score.prCommentWeight) * RULES.score.collab,
      merged: 1, lines: 999, commits: 1, direct: 1, directLines: 100,
      stylePrs: 0, styleCut: 0, collabCount: 4, prCommentOnly: 1, issuesFiled: 2,
      models: [{ label: gpt.label, count: 1 }, { label: trae.label, count: 1 }],
    },
  ];
  assert.ok(details[1].rawModel < 0, '扣分工具优先于同一 PR 中的加分模型');
  details.forEach((d, i) => {
    const e = expected[i];
    for (const field of ['rawPr', 'rawModel', 'rawCollab', 'styleCut']) close(d[field], e[field]);
    for (const field of ['merged', 'lines', 'commits', 'direct', 'directLines', 'stylePrs', 'collabCount', 'prCommentOnly', 'issuesFiled']) assert.equal(d[field], e[field], field);
    assert.ok(Number.isInteger(d.prCommentOnly));
    assert.deepEqual(Array.from(d.models, (m) => ({ ...m })), e.models.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)));
    const score = weeklyScore(e.rawPr, e.rawModel, e.rawCollab, RULES);
    for (const field of ['pr', 'model', 'collab', 'bonus']) close(d[field], score[field]);
    assert.equal(d.bonus, p.weekly.get(d.week));
  });
  for (const [field, total] of [['pr', 'bonusPr'], ['model', 'bonusModel'], ['collab', 'bonusCollab'], ['bonus', 'bonus']]) {
    close(details.reduce((sum, d) => sum + d[field], 0), p[total]);
  }
  assert.equal(details.reduce((sum, d) => sum + d.prCommentOnly, 0), p.prCommentOnly);
});

test('weeklyDetail includes actions at now, excludes future actions within the same week and keeps zero-score weeks', () => {
  const sunday = '2026-11-08T15:59:59Z';
  const monday = '2026-11-08T16:00:00Z';
  const future = '2026-11-08T16:00:01Z';
  const prs = [scorePr(1, future, 'TRAE CLI'), scorePr(2, monday, 'Claude Opus'), scorePr(3, sunday)];
  const issues = [scoreIssue(1, future), scoreIssue(2, monday), scoreIssue(3, sunday)];
  for (const now of [sunday, monday]) {
    const p = scorePerson(prs, issues, Date.parse(now));
    assert.deepEqual(Array.from(p.weeklyDetail, (d) => d.week), [...p.weekly.keys()]);
    assert.equal(p.weeklyDetail.length, now === sunday ? 1 : 2);
    for (const d of p.weeklyDetail) {
      assert.equal(d.merged, 1);
      assert.equal(d.issuesFiled, 1);
      assert.equal(d.collabCount, 1);
      assert.equal(d.prCommentOnly, 0);
      close(d.rawCollab, RULES.score.collab);
      assert.equal(d.models.length, 1);
      assert.equal(d.models[0].count, 1);
      assert.equal(d.bonus, p.weekly.get(d.week));
    }
  }

  const rules = { ...RULES, score: { ...RULES.score, collab: 0 } };
  const p = computeBoard({ org: 'example', members: [], repos: [{ name: 'project', prs: [], issues: [scoreIssue(1, monday)] }] }, rules, Date.parse(monday)).people[0];
  assert.equal(p.weeklyDetail.length, 1);
  assert.equal(p.weeklyDetail[0].bonus, 0);
  assert.equal(p.weeklyDetail[0].issuesFiled, 1);
  assert.equal(p.weeklyDetail[0].collabCount, 1);
  assert.equal(p.weeklyDetail[0].prCommentOnly, 0);
  assert.equal(p.weeklyDetail[0].rawCollab, 0);
  assert.deepEqual(Array.from(p.weeklyDetail, (d) => d.week), [...p.weekly.keys()]);
  assert.equal(scorePerson([{ ...scorePr(1, monday), mergedAt: null, closedAt: null }], [], Date.parse(monday)).weeklyDetail.length, 0);
});

test('weeklyDetail uses the same floating-point accumulation order as weekly for mixed collaboration weights', () => {
  const base = Date.parse(TIME);
  const at = (second) => new Date(base + second * 1000).toISOString();
  // 线程插入顺序是先两条 0.2 再两条 1；实际动作时间交替为 1、0.2、1、0.2。
  const prs = [1, 3].map((second, i) => ({
    ...activityPr({ comments: [comment(at(second), author)] }), number: i + 1,
  }));
  const p = scorePerson(prs, [scoreIssue(1, at(0)), scoreIssue(2, at(2))], base + 4000);
  const d = p.weeklyDetail[0];
  const weights = [1, RULES.score.prCommentWeight, 1, RULES.score.prCommentWeight];
  const raw = weights.reduce((sum, weight) => sum + RULES.score.collab * weight, 0);
  assert.equal(d.rawCollab, raw);
  const expected = weeklyScore(0, 0, raw);
  for (const field of ['pr', 'model', 'collab', 'bonus']) assert.equal(d[field], expected[field]);
  assert.equal(d.bonus, p.weekly.get(d.week));
});
