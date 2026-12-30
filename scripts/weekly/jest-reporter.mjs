import { writeFileSync } from 'node:fs';
import { relative } from 'node:path';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
export default class WeeklyReporter {
  onRunComplete(_contexts, results) {
    const tests = results.testResults.flatMap(suite =>
      suite.testResults.map(test => ({
        file: relative(root, suite.testFilePath),
        name: test.title,
        pass: test.status === 'passed' && !suite.testExecError && suite.numFailingTests === 0,
      })),
    );
    writeFileSync(process.env.AMAN_WEEKLY_RESULTS, JSON.stringify({ revision: process.env.GITHUB_SHA, tests }));
  }
}
