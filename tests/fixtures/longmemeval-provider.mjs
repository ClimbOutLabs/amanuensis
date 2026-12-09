// Preloaded only in the scorer's child process. No request reaches a provider.
import { appendFileSync } from 'node:fs';

let calls = 0;
globalThis.fetch = async (_url, options) => {
  const { messages } = JSON.parse(options.body);
  appendFileSync(process.env.CALLS, JSON.stringify(messages) + '\n');
  const index = calls++;
  if (process.env.FAILURE === 'http') {
    return { ok: false, status: 503 };
  }
  const answer = process.env.FAILURE === 'blank' ? ' ' : 'Reply ' + String(index / 2) + '\nSecond line';
  const verdict = process.env.VERDICT ?? JSON.stringify({ items: [{ n: 1, pass: index !== 3 }] });
  const content = index % 2 === 0 ? answer : verdict;
  return { ok: true, json: async () => ({ choices: [{ message: { content } }] }) };
};
