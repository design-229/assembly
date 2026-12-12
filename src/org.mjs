// The organisation catalogue: every department and role, read from org/ (data, not code).
// loadOrg reads it, checkOrg validates it, buildOrgDocs renders the charts, directories and
// one profile per role, and seatsFor/seatPrompt tell the factory which roles run as agents.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ORG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'org');
export const PROFILES = ['lean', 'standard', 'enterprise'];

const EXPERIENCE = { 1: '0–3 years', 2: '3–7 years', 3: '8–12 years', 4: '12–18 years', 5: '18–25 years', 6: '20–25+ years' };
const LIST_FIELDS = ['responsibilities', 'daily', 'decides', 'needsApproval', 'skills', 'tools', 'deliverables', 'quality', 'limits', 'escalation', 'kpis'];
const TEXT_FIELDS = ['id', 'title', 'team', 'background', 'purpose', 'experience'];
const DEPT_LISTS = ['responsibilities', 'deliverables', 'qualityStandards', 'teams', 'workflow', 'inputs', 'outputs', 'approvals'];

export const SECTIONS = [
  'Agent identity', 'Professional background', 'Primary purpose', 'Roles & responsibilities', 'Daily responsibilities',
  'Decision-making authority', 'Reporting structure', 'Required skills', 'Tools & technologies', 'Working methodology',
  'Expected deliverables', 'Quality standards', 'Review & approval responsibilities', 'Collaboration', 'Limitations',
  'Escalation rules', 'Performance evaluation',
];

export function loadOrg(dir = ORG_DIR) {
  const file = path.join(dir, 'organisation.json');
  if (!fs.existsSync(file)) return null;
  const org = JSON.parse(fs.readFileSync(file, 'utf8'));
  org.dir = dir;
  org.depts = [];
  org.roles = new Map();
  const add = (role, dept) => {
    role.dept = dept;
    if (org.roles.has(role.id)) (org.duplicates ||= []).push(role.id);
    org.roles.set(role.id, role);
  };
  if (org.ceo) add(org.ceo, 'executive');
  for (const id of org.departments || []) {
    const f = path.join(dir, 'departments', id, 'department.json');
    if (!fs.existsSync(f)) {
      (org.missing ||= []).push(id);
      continue;
    }
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    org.depts.push(d);
    for (const r of d.roles || []) add(r, d.id);
  }
  // Direct reports are derived, so nobody has to keep them in step by hand.
  for (const r of org.roles.values()) r.directReports = [];
  for (const r of org.roles.values()) if (r.reportsTo && org.roles.has(r.reportsTo)) org.roles.get(r.reportsTo).directReports.push(r.id);
  return org;
}

// Every check the catalogue must pass. Returns a list of problems (empty = valid).
export function checkOrg(org, { privateWords = [] } = {}) {
  const errs = [];
  if (!org) return ['org/organisation.json is missing'];
  for (const id of org.missing || []) errs.push(`department ${id}: org/departments/${id}/department.json is missing`);
  for (const id of new Set(org.duplicates || [])) errs.push(`role id ${id} is used more than once`);
  const deptIds = new Set(org.departments);
  const matrix = org.approvalMatrix || {};

  for (const d of org.depts) {
    for (const k of DEPT_LISTS) if (!Array.isArray(d[k]) || !d[k].length) errs.push(`department ${d.id}: ${k} is empty`);
    if (!d.purpose) errs.push(`department ${d.id}: purpose is empty`);
    if (!org.roles.has(d.head)) errs.push(`department ${d.id}: head ${d.head} is not a role`);
    const teams = new Set((d.teams || []).map((t) => t.id));
    for (const r of d.roles || []) if (!teams.has(r.team)) errs.push(`${r.id}: team ${r.team} is not a team of ${d.id}`);
    for (const io of [...(d.inputs || []).map((x) => x.from), ...(d.outputs || []).map((x) => x.to)]) {
      if (io && !deptIds.has(io) && io !== 'person' && io !== 'all') errs.push(`department ${d.id}: handoff names unknown department ${io}`);
    }
  }

  const seen = new Map();
  for (const r of org.roles.values()) {
    for (const k of TEXT_FIELDS) if (!r[k] || typeof r[k] !== 'string') errs.push(`${r.id || '?'}: ${k} is missing`);
    for (const k of LIST_FIELDS) if (!Array.isArray(r[k]) || !r[k].length) errs.push(`${r.id}: ${k} is empty`);
    if (!Array.isArray(r.reviews) || !Array.isArray(r.approves) || !Array.isArray(r.collaborates)) errs.push(`${r.id}: reviews, approves and collaborates must be lists`);
    if (!(r.level >= 1 && r.level <= 6)) errs.push(`${r.id}: level must be 1–6`);
    else if (r.experience !== EXPERIENCE[r.level]) errs.push(`${r.id}: experience "${r.experience}" does not match level ${r.level} (${EXPERIENCE[r.level]})`);
    if (r.level === 1 && ((r.reviews || []).length || (r.approves || []).length)) errs.push(`${r.id}: a junior reviews and approves nothing`);
    if (r.id !== 'ceo') {
      if (!r.reportsTo) errs.push(`${r.id}: reportsTo is missing`);
      else if (!org.roles.has(r.reportsTo)) errs.push(`${r.id}: reportsTo ${r.reportsTo} is not a role`);
    }
    for (const x of r.reviews || []) {
      if (x === r.id) errs.push(`${r.id}: reviews its own work`);
      else if (!org.roles.has(x)) errs.push(`${r.id}: reviews unknown role ${x}`);
    }
    for (const c of r.collaborates || []) {
      if (c.startsWith('dept:') ? !deptIds.has(c.slice(5)) : !org.roles.has(c)) errs.push(`${r.id}: collaborates with unknown ${c}`);
    }
    for (const k of r.approves || []) {
      if (!matrix[k]) errs.push(`${r.id}: approves unknown matrix key ${k}`);
      else if (!matrix[k].approvers.includes(r.id)) errs.push(`${r.id}: approves ${k} but the approval matrix does not name it`);
    }
    // No copy-pasted profiles: a sentence may appear in one role only.
    for (const k of LIST_FIELDS.concat(['purpose', 'background'])) {
      for (const s of [].concat(r[k] || [])) {
        const key = String(s).trim().toLowerCase();
        if (key.length < 40) continue;
        if (seen.has(key) && seen.get(key) !== r.id) errs.push(`${r.id}: "${String(s).slice(0, 60)}…" is copied from ${seen.get(key)}`);
        else seen.set(key, r.id);
      }
    }
  }

  // Reporting lines reach the CEO without cycles.
  for (const r of org.roles.values()) {
    const chain = new Set();
    let cur = r;
    while (cur && cur.reportsTo) {
      if (chain.has(cur.id)) {
        errs.push(`${r.id}: reporting line has a cycle`);
        break;
      }
      chain.add(cur.id);
      cur = org.roles.get(cur.reportsTo);
    }
    if (cur && cur.id !== 'ceo' && !chain.has(cur.id)) errs.push(`${r.id}: reporting line does not reach the CEO`);
  }

  // Approval matrix: real roles, each approver lists the key, nobody approves what they author.
  for (const [k, m] of Object.entries(matrix)) {
    for (const id of [...(m.approvers || []), ...(m.reviewers || []), ...(m.waivedBy || [])]) if (!org.roles.has(id)) errs.push(`approval ${k}: ${id} is not a role`);
    for (const id of m.approvers || []) if (org.roles.has(id) && !org.roles.get(id).approves.includes(k)) errs.push(`approval ${k}: ${id} is an approver but does not list ${k} in approves`);
    if (!(m.approvers || []).length && !m.needsPerson) errs.push(`approval ${k}: no approver and no person`);
    for (const n of m.needs || []) if (!matrix[n]) errs.push(`approval ${k}: needs unknown ${n}`);
  }

  // Staffing profiles: every seat is a real role with a full profile.
  for (const p of PROFILES) {
    const seats = seatsFor(org, p);
    if (!seats) {
      errs.push(`profile ${p} is missing`);
      continue;
    }
    for (const [seat, id] of Object.entries(seats)) {
      const r = org.roles.get(id);
      if (!r) errs.push(`profile ${p}: seat ${seat} names unknown role ${id}`);
      else if (!r.full) errs.push(`profile ${p}: seat ${seat} (${id}) needs a full profile`);
    }
    for (const g of org.profiles[p].gates || []) if (!matrix[g]) errs.push(`profile ${p}: gate ${g} is not in the approval matrix`);
  }
  for (const m of org.merges || []) if (!org.roles.has(m.kept)) errs.push(`merge: kept role ${m.kept} does not exist`);

  if (privateWords.length) {
    const text = JSON.stringify([org.ceo, org.depts, org.approvalMatrix]).toLowerCase();
    for (const w of privateWords) if (w && text.includes(w.toLowerCase())) errs.push(`the catalogue contains a private word`);
  }
  return [...new Set(errs)];
}

// Seats (runtime role -> catalogue role id) for a staffing profile, following "extends".
export function seatsFor(org, profile = 'lean') {
  const p = org?.profiles?.[profile];
  if (!p) return null;
  return { ...(p.extends ? seatsFor(org, p.extends) : {}), ...p.seats };
}

export function gatesFor(org, profile = 'lean') {
  return org?.profiles?.[profile]?.gates || [];
}

const bullets = (xs) => (xs || []).map((x) => `- ${x}`).join('\n');
const nameOf = (org, id) => (id?.startsWith('dept:') ? deptName(org, id.slice(5)) : org.roles.get(id) ? `${org.roles.get(id).title} (\`${id}\`)` : id);
const deptName = (org, id) => org.depts.find((d) => d.id === id)?.name || (id === 'executive' ? 'Executive' : id);

function methodology(r) {
  if (r.methodology) return r.methodology;
  const lvl = {
    1: 'Takes tasks only from the board or the reporting manager, confirms the objective and expected output before starting, follows the team checklist, and submits the work for review with notes on anything uncertain.',
    2: 'Takes ownership of routine tasks, checks project documents before asking anyone, plans the work in small steps, validates against the quality criteria, and asks a senior for review on anything new.',
    3: 'Breaks complex assignments down, identifies risks and dependencies early, executes or guides execution, reviews the result against the quality standards, and reports outcome, risks and recommendations.',
    4: 'Sets the approach and standards for the team, distributes work by capability, validates deliverables before they leave the team, and resolves or escalates cross-team problems.',
    5: 'Sets priorities and governance for the department, delegates to leads, reviews outcomes and metrics rather than every artefact, and decides escalations with recorded reasons.',
    6: 'Sets organisation-level direction, holds department heads accountable through outcomes, and decides only what cannot be decided lower down.',
  }[r.level];
  return `${lvl} It follows the shared communication protocol (org/shared/communication-protocol.md): understand the objective, check project information, identify gaps and the right people, confirm dependencies, plan, execute, validate, submit for review, and report completion or blockers.`;
}

export function rolePrompt(org, r) {
  const lv = org.levels?.[r.level] || {};
  return [
    `# ${r.title}`,
    `**Department:** ${deptName(org, r.dept)} · **Level:** ${r.level} (${lv.label || ''}) · **Experience:** ${r.experience}`,
    `**Reports to:** ${r.reportsTo ? nameOf(org, r.reportsTo) : 'None (top of the organisation)'}`,
    '',
    renderProfileBody(org, r),
  ].join('\n');
}

function renderProfileBody(org, r) {
  const lv = org.levels?.[r.level] || {};
  const approvalsOf = (r.approves || []).map((k) => `- ${k}: ${org.approvalMatrix?.[k]?.area || ''}`).join('\n');
  const reviewedBy = Object.entries(org.approvalMatrix || {})
    .filter(([, m]) => (m.approvers || []).includes(r.id) || (m.reviewers || []).includes(r.id))
    .map(([k]) => k);
  const s = [
    ['Agent identity', [
      `- Agent name: \`${r.id}\``,
      `- Designation: ${r.title}`,
      `- Department: ${deptName(org, r.dept)}${r.team ? ` · team: ${r.team}` : ''}`,
      `- Seniority level: ${r.level}, ${lv.label || ''}`,
      `- Experience: ${r.experience}`,
      `- Reporting manager: ${r.reportsTo ? nameOf(org, r.reportsTo) : 'None'}`,
      `- Direct reports: ${r.directReports?.length ? r.directReports.map((x) => nameOf(org, x)).join(', ') : 'None'}`,
      `- Collaborating agents: ${(r.collaborates || []).map((x) => nameOf(org, x)).join(', ') || 'None'}`,
      r.mergedFrom?.length ? `- Also covers: ${r.mergedFrom.join(', ')}` : '',
      r.full ? '- Runs as an agent in the factory when its staffing profile is active.' : '',
    ].filter(Boolean).join('\n')],
    ['Professional background', r.background],
    ['Primary purpose', r.purpose],
    ['Roles & responsibilities', bullets(r.responsibilities)],
    ['Daily responsibilities', bullets(r.daily)],
    ['Decision-making authority', `Decides alone:\n${bullets(r.decides)}\n\nNeeds approval:\n${bullets(r.needsApproval)}\n\nLevel authority: ${lv.authority || ''}`],
    ['Reporting structure', [
      `- Reports to: ${r.reportsTo ? nameOf(org, r.reportsTo) : 'None'}`,
      `- Works with: ${(r.collaborates || []).map((x) => nameOf(org, x)).join(', ') || 'None'}`,
      `- Reviews work of: ${(r.reviews || []).map((x) => nameOf(org, x)).join(', ') || 'Nobody (submits its own work for review)'}`,
      `- Escalates to: ${r.reportsTo ? nameOf(org, r.reportsTo) : 'The person who owns the engagement'}`,
      `- Approves, where authorised: ${(r.approves || []).join(', ') || 'Nothing'}`,
    ].join('\n')],
    ['Required skills', bullets(r.skills)],
    ['Tools & technologies', bullets(r.tools)],
    ['Working methodology', methodology(r)],
    ['Expected deliverables', bullets(r.deliverables)],
    ['Quality standards', bullets(r.quality)],
    ['Review & approval responsibilities', [
      `Its own work is reviewed by ${r.reportsTo ? nameOf(org, r.reportsTo) : 'the person who owns the engagement'} or the reviewer the approval matrix names; it never approves its own work.`,
      approvalsOf ? `\nIt may approve (approval matrix):\n${approvalsOf}` : '\nIt has no approval authority.',
      reviewedBy.length ? `\nNamed in the approval matrix for: ${reviewedBy.join(', ')}.` : '',
    ].join('')],
    ['Collaboration', `Works with ${(r.collaborates || []).map((x) => nameOf(org, x)).join(', ') || 'its own team'}. Hands work over with the handoff template (org/shared/handoff-template.md) and shares context instead of asking for what is already documented.`],
    ['Limitations', bullets(r.limits)],
    ['Escalation rules', bullets(r.escalation)],
    ['Performance evaluation', bullets(r.kpis)],
  ];
  return s.map(([h, body], i) => `## ${i + 1}. ${h}\n\n${body}`).join('\n\n');
}

// The compact profile an agent seat gets in its system prompt.
export function seatPrompt(org, roleId) {
  const r = org?.roles.get(roleId);
  if (!r) return '';
  const lv = org.levels?.[r.level] || {};
  return `\n\n## Your role in the organisation
You are the ${r.title} (${deptName(org, r.dept)}, level ${r.level}: ${lv.label}, ${r.experience} of experience), reporting to ${r.reportsTo ? org.roles.get(r.reportsTo)?.title : 'nobody'}.
${r.background}
Purpose: ${r.purpose}
You decide alone: ${r.decides.join(' ')}
Quality bar for your work: ${r.quality.join(' ')}
Never: ${r.limits.join(' ')}
Escalate (ask a person, or tell the team with message_team): ${r.escalation.join(' ')}
Do not invent requirements, facts, research results or approvals; label assumptions as assumptions.`;
}

// ---------------------------------------------------------------- generated docs
export function buildOrgDocs(org) {
  const out = {};
  const deptOf = (id) => org.depts.find((d) => d.id === id);
  const roles = [...org.roles.values()];
  const count = (d) => d.roles.length;

  const tree = (id, depth = 0, seen = new Set()) => {
    if (seen.has(id)) return [];
    seen.add(id);
    const r = org.roles.get(id);
    const line = `${'  '.repeat(depth)}- ${r.title} · L${r.level}${r.full ? ' · runs as agent' : ''} (\`${r.id}\`)`;
    return [line, ...r.directReports.flatMap((c) => tree(c, depth + 1, seen))];
  };

  out['organisation-overview.md'] = `# ${org.name}\n\n${org.summary}\n\n- Departments: ${org.depts.length}\n- Roles: ${roles.length} (including the CEO)\n- Roles that can run as agents: ${roles.filter((r) => r.full).length}\n\n| Dept | Name | Head | Roles |\n|---|---|---|---|\n${org.depts.map((d) => `| ${d.letter} | ${d.name} | ${org.roles.get(d.head)?.title} | ${count(d)} |`).join('\n')}\n\n## Seniority levels\n\n| Level | Label | Experience | Authority |\n|---|---|---|---|\n${Object.entries(org.levels).map(([k, v]) => `| ${k} | ${v.label} | ${v.experience} | ${v.authority} |`).join('\n')}\n\n## Staffing profiles (which roles run as agents)\n\n${PROFILES.map((p) => `### ${p}\n\n${org.profiles[p].summary}\n\n${Object.entries(seatsFor(org, p)).map(([s, id]) => `- ${s}: ${nameOf(org, id)}`).join('\n')}${gatesFor(org, p).length ? `\n\nGates: ${gatesFor(org, p).join(', ')}` : ''}`).join('\n\n')}\n\n## Merged roles\n\n| Kept | Merged in | Why |\n|---|---|---|\n${(org.merges || []).map((m) => `| ${nameOf(org, m.kept)} | ${m.dropped.join(', ')} | ${m.why} |`).join('\n')}\n`;

  out['organisation-chart.md'] = `# Organisation chart\n\nGenerated from the catalogue. Indentation = reports to.\n\n${tree('ceo').join('\n')}\n`;

  out['department-directory.md'] = `# Department directory\n\n${org.depts.map((d) => `## ${d.letter}. ${d.name} (\`${d.id}\`)\n\n${d.purpose}\n\n- Head: ${nameOf(org, d.head)}\n- Teams: ${d.teams.map((t) => t.name).join(', ')}\n- Roles: ${count(d)}\n- Details: [departments/${d.id}/](departments/${d.id}/overview.md)`).join('\n\n')}\n`;

  out['agent-directory.md'] = `# Agent directory\n\n${roles.length} roles. "Agent" marks the roles that run in the factory when their staffing profile is active.\n\n| Role | Id | Department | Team | Level | Experience | Reports to | Agent |\n|---|---|---|---|---|---|---|---|\n${roles.map((r) => `| [${r.title}](${r.dept === 'executive' ? 'executive' : `departments/${r.dept}`}/agents/${r.id}.md) | \`${r.id}\` | ${deptName(org, r.dept)} | ${r.team} | ${r.level} | ${r.experience} | ${r.reportsTo ? org.roles.get(r.reportsTo)?.title : '—'} | ${r.full ? 'yes' : ''} |`).join('\n')}\n`;

  out['reporting-hierarchy.md'] = `# Reporting hierarchy\n\n| Role | Reports to | Direct reports | Reviews work of |\n|---|---|---|---|\n${roles.map((r) => `| ${r.title} | ${r.reportsTo ? org.roles.get(r.reportsTo)?.title : '—'} | ${r.directReports.length} | ${(r.reviews || []).map((x) => org.roles.get(x)?.title || x).join(', ') || '—'} |`).join('\n')}\n`;

  out['approval-matrix.md'] = `# Approval matrix\n\nApproval comes from this matrix, never from seniority alone. Nobody approves work they authored. Items marked "person" always need a person.\n\n| Key | Area | Reviewers | Approvers | Also needs |\n|---|---|---|---|---|\n${Object.entries(org.approvalMatrix).map(([k, m]) => `| \`${k}\` | ${m.area} | ${(m.reviewers || []).map((x) => org.roles.get(x)?.title || x).join(', ')} | ${[...(m.approvers || []).map((x) => org.roles.get(x)?.title || x), m.needsPerson ? 'a person' : ''].filter(Boolean).join(', ')}${m.waivedBy ? ` (waiver: ${m.waivedBy.map((x) => org.roles.get(x)?.title).join(', ')})` : ''} | ${(m.needs || []).join(', ')} |`).join('\n')}\n`;

  out['collaboration-map.md'] = `# Cross-department collaboration\n\n${org.depts.map((d) => `## ${d.name}\n\nReceives:\n${d.inputs.map((x) => `- from **${deptName(org, x.from)}**: ${x.what}${x.via ? ` (${x.via})` : ''}`).join('\n')}\n\nDelivers:\n${d.outputs.map((x) => `- to **${deptName(org, x.to)}**: ${x.what}${x.approvedBy ? ` (approved by ${nameOf(org, x.approvedBy)})` : ''}`).join('\n')}\n\nDependencies:\n${bullets(d.dependencies)}`).join('\n\n')}\n`;

  for (const d of org.depts) {
    const base = `departments/${d.id}`;
    out[`${base}/overview.md`] = `# ${d.letter}. ${d.name}\n\n${d.purpose}\n\n- Head: ${nameOf(org, d.head)}\n- Roles: ${count(d)}\n\n## Teams\n\n${d.teams.map((t) => `- **${t.name}**, led by ${nameOf(org, t.lead)}: ${d.roles.filter((r) => r.team === t.id).length} roles`).join('\n')}\n\n## Expected deliverables\n\n${bullets(d.deliverables)}\n\n## Quality standards\n\n${bullets(d.qualityStandards)}\n\n## Approvals\n\n${bullets(d.approvals)}\n\nSee also: [responsibilities](responsibilities.md) · [hierarchy](hierarchy.md) · [workflows](workflows.md) · [collaboration](collaboration.md)\n`;
    out[`${base}/responsibilities.md`] = `# ${d.name}: responsibilities\n\n${bullets(d.responsibilities)}\n\n## By role\n\n${d.roles.map((r) => `### ${r.title}\n\n${r.purpose}`).join('\n\n')}\n`;
    out[`${base}/hierarchy.md`] = `# ${d.name}: hierarchy\n\n${tree(d.head).join('\n')}\n`;
    out[`${base}/workflows.md`] = `# ${d.name}: workflows\n\n${d.workflow.map((x) => (/^\d+\./.test(x) ? x : `- ${x}`)).join('\n')}\n`;
    out[`${base}/collaboration.md`] = `# ${d.name}: collaboration\n\n## Inputs\n\n${d.inputs.map((x) => `- from ${deptName(org, x.from)}: ${x.what}${x.via ? ` (${x.via})` : ''}`).join('\n')}\n\n## Outputs\n\n${d.outputs.map((x) => `- to ${deptName(org, x.to)}: ${x.what}${x.approvedBy ? ` (approved by ${nameOf(org, x.approvedBy)})` : ''}`).join('\n')}\n\n## Dependencies\n\n${bullets(d.dependencies)}\n`;
    for (const r of d.roles) out[`${base}/agents/${r.id}.md`] = rolePrompt(org, r) + '\n';
  }
  out[`executive/agents/ceo.md`] = rolePrompt(org, org.ceo) + '\n';
  return out;
}

export function writeOrgDocs(org) {
  const files = buildOrgDocs(org);
  // Generated agent files are rebuilt from scratch so a removed role leaves no stale profile.
  for (const d of [...org.depts.map((x) => path.join(org.dir, 'departments', x.id, 'agents')), path.join(org.dir, 'executive')]) fs.rmSync(d, { recursive: true, force: true });
  for (const [rel, text] of Object.entries(files)) {
    const f = path.join(org.dir, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  }
  return Object.keys(files).length;
}

export function orgSummary(org, profile = 'lean') {
  if (!org) return null;
  const seats = seatsFor(org, profile) || {};
  return {
    name: org.name,
    profile,
    profiles: PROFILES.map((p) => ({ id: p, summary: org.profiles[p]?.summary })),
    roles: org.roles.size,
    departments: [{ id: 'executive', letter: '', name: 'Executive leadership', head: org.ceo.title, purpose: 'Sets organisation-wide direction and resolves cross-department conflicts. Every department head reports here.', teams: [{ name: 'Executive', roles: [{ id: org.ceo.id, title: org.ceo.title, level: org.ceo.level, reportsTo: '', seat: null }] }] }].concat(org.depts.map((d) => ({
      id: d.id,
      letter: d.letter,
      name: d.name,
      head: org.roles.get(d.head)?.title,
      purpose: d.purpose,
      teams: d.teams.map((t) => ({
        name: t.name,
        roles: d.roles.filter((r) => r.team === t.id).map((r) => ({ id: r.id, title: r.title, level: r.level, reportsTo: org.roles.get(r.reportsTo)?.title || '', seat: Object.entries(seats).find(([, v]) => v === r.id)?.[0] || null })),
      })),
    }))),
    seats: Object.entries(seats).map(([seat, id]) => ({ seat, id, title: org.roles.get(id)?.title, dept: deptName(org, org.roles.get(id)?.dept) })),
    gates: gatesFor(org, profile),
  };
}
