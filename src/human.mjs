// The way the factory reaches a person. A question shows in the terminal and on the big
// screen (status waiting_on_human). Answer by typing in the terminal, or from any shell:
//   assembly answer <id> "your answer"
// No answer before the timeout: the factory takes its stated default and writes that down.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function questionsDir(home) {
  return path.join(home, 'questions');
}

export function listPending(home) {
  const dir = questionsDir(home);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')))
    .filter((q) => !fs.existsSync(path.join(dir, `${q.id}.answer.txt`)) && !q.closed);
}

export function writeAnswer(home, id, text) {
  const dir = questionsDir(home);
  if (!fs.existsSync(path.join(dir, `${id}.json`))) throw new Error(`No question with id ${id}`);
  fs.writeFileSync(path.join(dir, `${id}.answer.txt`), String(text));
}

export class Human {
  constructor({ home, logger, reporter, timeoutMin = 10, interactive = Boolean(process.stdin.isTTY), onAnswered }) {
    Object.assign(this, { home, logger, reporter, timeoutMin, interactive, onAnswered });
    fs.mkdirSync(questionsDir(home), { recursive: true });
  }

  async ask({ question, options = [], def, why = '' }) {
    const id = `q${Date.now().toString(36)}`;
    const file = path.join(questionsDir(this.home), `${id}.json`);
    const record = { id, question, options, default: def, why, askedAt: new Date().toISOString() };
    fs.writeFileSync(file, JSON.stringify(record, null, 2));
    const prev = this.reporter?.state.now;
    await this.reporter?.status('waiting_on_human', `Question for the team: ${question}`);
    const banner = [
      '',
      '================ THE FACTORY HAS A QUESTION ================',
      `id:       ${id}`,
      `question: ${question}`,
      why ? `why:      ${why}` : '',
      options.length ? `options:  ${options.join(' | ')}` : '',
      `default:  ${def}  (used automatically after ${this.timeoutMin} min)`,
      `answer:   type it here and press Enter, or run: assembly answer ${id} "..."`,
      '============================================================',
      '',
    ].filter(Boolean).join('\n');
    console.log(banner);
    const answer = await this.wait(id, this.timeoutMin * 60000);
    record.closed = true;
    fs.writeFileSync(file, JSON.stringify(record, null, 2));
    let result;
    if (answer !== null && answer.trim()) {
      result = { answer: answer.trim(), by: 'human' };
      await this.onAnswered?.(`Answered question ${id}: ${question}`);
    } else {
      result = { answer: def, by: 'default' };
    }
    this.logger?.question({ id, question, options, def, answer: result.answer, by: result.by });
    this.logger?.decision({
      topic: question,
      decision: result.answer,
      reason: result.by === 'human' ? 'Answered by a person on the team.' : `No answer within ${this.timeoutMin} min, so the factory used its stated default on purpose. ${why}`,
      by: result.by === 'human' ? 'human' : 'factory',
    });
    await this.reporter?.status('working', prev);
    return result;
  }

  async wait(id, timeoutMs) {
    const answerFile = path.join(questionsDir(this.home), `${id}.answer.txt`);
    const ac = new AbortController();
    let typed = null;
    let rl = null;
    if (this.interactive) {
      rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      rl.question('> ', { signal: ac.signal }).then((t) => { typed = t; }, () => {});
    }
    const until = Date.now() + timeoutMs;
    try {
      while (Date.now() < until) {
        if (typed !== null) return typed;
        if (fs.existsSync(answerFile)) return fs.readFileSync(answerFile, 'utf8');
        await sleep(1500);
      }
      return null;
    } finally {
      ac.abort();
      rl?.close();
    }
  }
}
