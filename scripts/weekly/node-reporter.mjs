import { relative } from 'node:path';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
export default async function* report(source) {
  const tests = [];
  for await (const { type, data } of source) {
    if (data.file && (type === 'test:pass' || type === 'test:fail')) {
      tests.push({
        file: relative(root, data.file),
        name: data.name,
        pass: type === 'test:pass' && !data.skip && !data.todo,
      });
    }
  }
  yield JSON.stringify({ revision: process.env.GITHUB_SHA, tests });
}
