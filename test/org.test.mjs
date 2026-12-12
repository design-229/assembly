import test from 'node:test';
import assert from 'node:assert/strict';
import { loadOrg, checkOrg, seatsFor, buildOrgDocs, seatPrompt, SECTIONS, PROFILES } from '../src/org.mjs';
import { TaskBoard, stagesFor, canApprove, rolesFor, roleOf, ROLES } from '../src/team.mjs';

const org = loadOrg();

test('org: the catalogue passes every check (11 departments, real reporting lines, valid approvals)', () => {
  const errs = checkOrg(org, { privateWords: String(process.env.ASSEMBLY_PRIVATE_WORDS || '').split(',').map((w) => w.trim()).filter(Boolean) });
  assert.deepEqual(errs, []);
  assert.equal(org.depts.length, 11);
  assert.ok(org.roles.size > 250, `only ${org.roles.size} roles`);
});

test('org: every seat in every staffing profile is a real role with a full profile, and runs as a factory role', () => {
  for (const p of PROFILES) {
    for (const [seat, id] of Object.entries(seatsFor(org, p))) {
      assert.ok(org.roles.get(id)?.full, `${p}/${seat}: ${id}`);
      assert.ok(ROLES[seat], `seat ${seat} has a factory role`);
    }
  }
  const lean = seatsFor(org, 'lean');
  const ent = seatsFor(org, 'enterprise');
  for (const k of Object.keys(lean)) assert.equal(ent[k], lean[k], 'enterprise keeps every lean seat');
  assert.deepEqual(Object.keys(rolesFor('lean')).sort(), ['analyst', 'architect', 'designer', 'engineer', 'lead', 'qa', 'release', 'tech-lead']);
});

test('org: every role renders all 17 sections of the universal template', () => {
  const files = buildOrgDocs(org);
  const agents = Object.entries(files).filter(([f]) => f.includes('/agents/'));
  assert.equal(agents.length, org.roles.size);
  for (const [f, text] of agents) for (const [i, s] of SECTIONS.entries()) assert.ok(text.includes(`## ${i + 1}. ${s}`), `${f} lacks ${s}`);
  for (const f of ['organisation-chart.md', 'agent-directory.md', 'approval-matrix.md', 'reporting-hierarchy.md', 'collaboration-map.md']) assert.ok(files[f]);
  assert.match(seatPrompt(org, 'security-appsec-engineer'), /Your role in the organisation/);
});

test('org: juniors approve nothing, and seniority never grants approval by itself', () => {
  for (const r of org.roles.values()) if (r.level === 1) assert.deepEqual([r.reviews, r.approves], [[], []], r.id);
  const m = org.approvalMatrix;
  assert.equal(canApprove(m, 'security', 'security-appsec-engineer', 'eng-fullstack-senior'), true);
  assert.equal(canApprove(m, 'security', 'eng-cto', 'eng-fullstack-senior'), false, 'the CTO does not sign off security');
  assert.equal(canApprove(m, 'code', 'eng-software-architect', 'eng-software-architect'), false, 'never your own work');
  assert.equal(canApprove(m, 'publishing', 'marketing-cmo', 'marketing-content-creator-senior'), false, 'publishing needs a person');
});

test('board: profiles add stages in order; review needs an independent, authorised approver', () => {
  assert.deepEqual(stagesFor('lean').map((s) => s.key), ['analyse', 'architecture', 'ux', 'plan', 'verify', 'qa', 'review', 'release']);
  assert.deepEqual(stagesFor('standard').map((s) => s.key), ['analyse', 'acceptance', 'architecture', 'ux', 'plan', 'verify', 'qa', 'accessibility', 'review', 'security', 'release']);
  assert.equal(stagesFor('enterprise').length, 18);
  for (const s of stagesFor('enterprise')) {
    assert.ok(ROLES[s.role], `${s.key}: ${s.role}`);
    for (const r of [].concat(s.reviewer || [])) assert.notEqual(r, s.role, `${s.key} reviews itself`);
    if (s.approval && s.reviewer) { const last = [].concat(s.reviewer).at(-1); const seats = seatsFor(org, 'enterprise'); assert.ok(canApprove(org.approvalMatrix, s.approval, seats[last], seats[s.role]), `${s.key}: the last reviewer ${last} must be allowed to approve ${s.approval}`); }
  }

  const b = new TaskBoard();
  b.addStages('j', { profile: 'enterprise', seats: seatsFor(org, 'enterprise') });
  const prd = b.stage('j', 'prd');
  assert.equal(prd.owner, 'product-pm-senior');
  assert.equal(prd.reviewer, 'product-pm-manager');
  assert.throws(() => b.submitForReview(prd.id, 'product-pm-senior'), /own author/);
  b.submitForReview(prd.id, 'product-pm-manager');
  assert.equal(prd.status, 'under_review');
  assert.throws(() => b.decide(prd.id, { by: 'product-pm-senior', verdict: 'approve', matrix: org.approvalMatrix }), /own author/);
  assert.throws(() => b.decide(prd.id, { by: 'ux-head', verdict: 'approve', matrix: org.approvalMatrix }), /may not approve/);
  b.decide(prd.id, { by: 'product-pm-manager', verdict: 'changes', matrix: org.approvalMatrix });
  assert.equal(prd.status, 'changes_requested');
  b.decide(prd.id, { by: 'product-pm-manager', verdict: 'approve', matrix: org.approvalMatrix });
  assert.equal(prd.status, 'approved');
  assert.match(b.render(), /\[a\] \*\*Write the product requirements/);
});

test('board: engineers take high priority first and wait for dependencies', () => {
  const b = new TaskBoard();
  b.add('j', [{ id: 'T1', title: 'one' }, { id: 'T2', title: 'two' }]);
  const urgent = b.addOne('j', { title: 'urgent', priority: 'high', dependsOn: ['T2'] });
  const hot = b.addOne('j', { title: 'hot', priority: 'high' });
  assert.equal(b.claim('j', 'e1').id, hot.id, 'high priority first');
  assert.equal(b.claim('j', 'e2').id, 'j/T1', 'urgent waits for T2');
  const t2 = b.claim('j', 'e3');
  assert.equal(t2.id, 'j/T2');
  assert.equal(b.claim('j', 'e4'), null);
  b.complete('j/T2', { ok: true });
  assert.equal(b.claim('j', 'e4').id, urgent.id);
  assert.throws(() => b.setStatus(urgent.id, 'nope'), /Unknown status/);
  b.setStatus(urgent.id, 'blocked', 'waiting for an API key from a person');
  assert.match(b.render(), /Blocker: waiting for an API key/);
});

test('roles: organisation stage agents map to their seats', () => {
  assert.equal(roleOf('prd-main'), 'product-manager');
  assert.equal(roleOf('signoff-prd-main'), 'product-manager-approver');
  assert.equal(roleOf('signoff-marketing-main'), 'marketing-approver');
  assert.equal(roleOf('security-main-1'), 'security');
  assert.equal(roleOf('fix-security-main'), 'engineer');
  assert.equal(roleOf('writer-main'), 'writer');
  assert.equal(roleOf('docs-main'), 'release');
});

test('the analyst can skip optional stages, never core ones', async () => {
  const { Factory } = await import('../src/factory.mjs');
  const { TaskBoard } = await import('../src/team.mjs');
  const board = new TaskBoard();
  board.addStages('main', { profile: 'enterprise' });
  const decisions = [];
  const self = {
    orgProfile: 'enterprise', board, logger: { decision: (d) => decisions.push(d) },
    state: { jobs: { main: { spec: { process: { size: 'small', skip: [{ stage: 'retro', why: 'small fix' }, { stage: 'prd', why: 'one line change' }, { stage: 'review', why: 'trust me' }, { stage: 'security', why: 'no' }] } } } } },
    hasStage: Factory.prototype.hasStage,
  };
  const wants = Factory.prototype.wants.bind(self);
  assert.equal(wants('main', 'retro'), false);
  assert.equal(wants('main', 'prd'), false);
  assert.match(board.stage('main', 'retro').summary, /Not needed: small fix/);
  assert.equal(board.stage('main', 'retro').status, 'done');
  assert.equal(wants('main', 'launch'), true, 'a stage nobody skipped still runs');
  assert.equal(wants('main', 'review'), true, 'core stages cannot be skipped');
  assert.equal(wants('main', 'security'), true);
  assert.equal(decisions.length, 2);
  const lean = { ...self, orgProfile: 'lean' };
  assert.equal(Factory.prototype.wants.call(lean, 'main', 'retro'), false, 'a stage the profile lacks never runs');
  assert.ok(stagesFor('enterprise').length === 18);
});
