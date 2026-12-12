#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDotEnv, loadConfig, parseArgs } from '../src/config.mjs';
import { Reporter } from '../src/reporter.mjs';
import { listPending, writeAnswer } from '../src/human.mjs';
import { scanForWords } from '../src/scan.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadDotEnv(path.join(process.cwd(), '.env'));
loadDotEnv(path.join(root, '.env'));
const args = parseArgs(process.argv.slice(2));
const cmd = args._[0] || 'help';

const HELP = `assembly: a hands-off software factory

  assembly doctor [--repo URL] [--report] [--postgres]   prove the setup before the reveal
  assembly run --repo URL --problem SRC [--watch-until HH:MM] [--org lean|standard|enterprise]
                                                     start (or resume) a job; --org picks which
                                                     organisation roles run as agents (default lean)
  assembly org check | build | list [--org PROFILE]  validate the organisation catalogue, rebuild
                                                     its docs, or list departments and seats
       SRC is a file path, issue:N, repo:path/in/repo, a URL, or the text itself
  assembly dashboard [--port 4777] [--projects DIR] [--work-dir DIR] [--event-mode]
                                                     live web dashboard: watch and steer runs
  assembly questions                                     questions waiting for a person
  assembly answer ID "text"                              answer one
  assembly status                                        stage, checks, cost, last log lines
  assembly report TYPE [--now TEXT] [--message TEXT]     send one dashboard message by hand
  assembly scan                                          look for ASSEMBLY_PRIVATE_WORDS in this repo

Settings come from environment variables or .env (see .env.example).`;

async function main() {
  const cfg = loadConfig(args);
  switch (cmd) {
    case 'run': {
      const { Factory } = await import('../src/factory.mjs');
      const factory = new Factory(cfg);
      const stop = (sig) => {
        factory.logger.warn(sig === 'SIGHUP' ? 'Stopped: the terminal it ran in was closed. Restart with the same command to resume.' : 'Interrupted by a person. Restart with the same command to resume.');
        factory.save();
        factory.stopApp();
        process.exit(130);
      };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
      process.on('SIGHUP', stop);
      return factory.run();
    }
    case 'dashboard': {
      const { serveDashboard } = await import('../src/dashboard.mjs');
      const projectsDir = path.resolve(args.projects || process.env.ASSEMBLY_PROJECTS_DIR || path.join(process.cwd(), 'projects'));
      fs.mkdirSync(projectsDir, { recursive: true });
      const extra = [cfg.home, ...String(args['work-dir'] || '').split(',').filter(Boolean)].filter((d) => fs.existsSync(d));
      const dash = await serveDashboard({ port: Number(args.port || process.env.ASSEMBLY_DASHBOARD_PORT || 4777), projectsDir, extraHomes: extra, eventMode: cfg.eventMode, llm: cfg.llm, log: (m) => console.log(`${new Date().toLocaleTimeString()} ${m}`) });
      console.log(`Assembly dashboard: ${dash.link}`);
      console.log(`Projects folder: ${projectsDir}${cfg.eventMode ? '\nEVENT MODE: steering is locked; people can watch, restart and answer questions.' : ''}`);
      console.log('Press Ctrl+C to stop the dashboard (running factories keep going).');
      await new Promise(() => {});
      return 0;
    }
    case 'doctor': {
      const { doctor } = await import('../src/doctor.mjs');
      return doctor(cfg, args, root);
    }
    case 'questions': {
      const pending = listPending(cfg.home);
      if (!pending.length) console.log('No questions waiting.');
      for (const q of pending) console.log(`${q.id}  ${q.question}\n      options: ${(q.options || []).join(' | ') || '(free text)'}  default: ${q.default}\n`);
      return 0;
    }
    case 'answer': {
      const [, id, ...rest] = args._;
      if (!id || !rest.length) throw new Error('Usage: assembly answer ID "text"');
      writeAnswer(cfg.home, id, rest.join(' '));
      console.log(`Answer saved for ${id}. The factory picks it up within a few seconds.`);
      return 0;
    }
    case 'status': {
      const file = path.join(cfg.home, 'state.json');
      if (!fs.existsSync(file)) {
        console.log('No run yet.');
        return 0;
      }
      const s = JSON.parse(fs.readFileSync(file, 'utf8'));
      console.log(`Started ${s.startedAt}${s.doneAt ? `, done ${s.doneAt}` : ''}`);
      console.log(`Human interventions: ${s.human_interventions}, restarts: ${s.restarts || 0}`);
      for (const [k, j] of Object.entries(s.jobs || {})) console.log(`- ${k}: ${j.status} ${j.label || ''} ${j.finalTests ? JSON.stringify(j.finalTests) : ''}`);
      if (s.team && Object.keys(s.team).length) console.log(`Team: ${Object.entries(s.team).map(([r, b]) => `${r} ${b.runs} runs/${b.tokens} tok${b.overBudget ? ` (${b.overBudget} over budget)` : ''}`).join('; ')}`);
      if (s.board?.length) for (const t of s.board) console.log(`  ${{ todo: '[ ]', in_progress: '[~]', done: '[x]', failed: '[!]' }[t.status]} ${t.id} ${t.title}`);
      if (s.usage) console.log(`LLM calls: ${s.usage.llm_calls}; ${(s.usage.by_model || []).map((m) => `${m.model} in=${m.input_tokens} out=${m.output_tokens}`).join('; ')}`);
      const log = path.join(cfg.repoDir, 'factory-logs', 'run.log');
      if (fs.existsSync(log)) console.log(`\nLast log lines:\n${fs.readFileSync(log, 'utf8').trim().split('\n').slice(-15).join('\n')}`);
      return 0;
    }
    case 'report': {
      const type = args._[1] || 'heartbeat';
      const rep = new Reporter({ url: cfg.report.url, token: cfg.report.token, log: (l, m) => console.error(m) });
      if (!rep.enabled) throw new Error('Set FACTORY_SERVER and FACTORY_TOKEN first.');
      const extra = {};
      if (args.now) extra.now = args.now;
      if (args.message) extra.message = args.message;
      if (args.stage) extra.stage = args.stage;
      if (args.status) extra.status = args.status;
      if (type === 'pipeline') extra.stages = String(args.stages || 'setup,triage,plan,implement,verify,browser-qa,review,ship').split(',');
      const r = await rep.send(type, extra, { critical: true });
      console.log(JSON.stringify(r, null, 2));
      return r.status && r.status < 300 ? 0 : 1;
    }
    case 'org': {
      const { loadOrg, checkOrg, writeOrgDocs, seatsFor, gatesFor } = await import('../src/org.mjs');
      const org = loadOrg();
      const sub = args._[1] || 'check';
      const privateWords = String(process.env.ASSEMBLY_PRIVATE_WORDS || '').split(',').map((w) => w.trim()).filter(Boolean);
      const errs = checkOrg(org, { privateWords });
      if (sub === 'check' || errs.length) {
        if (errs.length) {
          console.log(`Organisation catalogue: ${errs.length} problem(s)`);
          for (const e of errs) console.log(`- ${e}`);
          process.exit(1);
        }
        console.log(`Organisation catalogue is valid: ${org.depts.length} departments, ${org.roles.size} roles, ${[...org.roles.values()].filter((r) => r.full).length} can run as agents.`);
      }
      if (sub === 'build') console.log(`Wrote ${writeOrgDocs(org)} files under org/.`);
      if (sub === 'list') {
        for (const d of org.depts) console.log(`${d.letter}. ${d.name.padEnd(40)} ${String(d.roles.length).padStart(3)} roles · head: ${org.roles.get(d.head).title}`);
        const p = args.org || 'lean';
        console.log(`\nSeats in the ${p} profile:`);
        for (const [seat, id] of Object.entries(seatsFor(org, p) || {})) console.log(`  ${seat.padEnd(26)} ${org.roles.get(id)?.title} (${id})`);
        if (gatesFor(org, p).length) console.log(`Gates: ${gatesFor(org, p).join(', ')}`);
      }
      break;
    }
    case 'scan': {
      if (!cfg.privateWords.length) throw new Error('Set ASSEMBLY_PRIVATE_WORDS (comma-separated) in your local .env first.');
      const hits = await scanForWords(root, cfg.privateWords);
      console.log(hits.length ? `Found ${hits.length}:\n${hits.join('\n')}` : 'Clean: no private words in files, file names, history or git identity.');
      return hits.length ? 1 : 0;
    }
    default:
      console.log(HELP);
      return cmd === 'help' || cmd === '--help' ? 0 : 1;
  }
}

main().then(
  (code) => { process.exitCode = code ?? 0; },
  (err) => {
    console.error(`assembly: ${err.message}`);
    process.exitCode = 1;
  },
);
