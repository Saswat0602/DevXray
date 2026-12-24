import * as assert from 'assert';
import {
  findCircularDependencies,
  isSemverOutdated,
} from '../../analyzer/features/dependencyAnalyzer';
import { CodebaseGraph } from '../../core/types/Dependency';

suite('Dependency Analyzer Test Suite', () => {
  test('Should compare semver ranges and prereleases accurately', () => {
    assert.strictEqual(isSemverOutdated('^1.2.3', '1.3.0'), true);
    assert.strictEqual(isSemverOutdated('~2.0.0', '2.0.0'), false);
    assert.strictEqual(isSemverOutdated('3.0.0', '2.9.9'), false);
    assert.strictEqual(isSemverOutdated('1.0.0-beta.1', '1.0.0'), true);
    assert.strictEqual(isSemverOutdated('1.0.0-alpha.1', '1.0.0-beta.1'), true);
    assert.strictEqual(isSemverOutdated('1.0.0', '1.0.0-rc.1'), false);
  });

  test('Should ignore non-registry specs', () => {
    assert.strictEqual(isSemverOutdated('workspace:*', '9.9.9'), false);
    assert.strictEqual(isSemverOutdated('file:../local', '9.9.9'), false);
    assert.strictEqual(isSemverOutdated('git+https://example.com/repo.git', '9.9.9'), false);
    assert.strictEqual(isSemverOutdated('*', '9.9.9'), false);
    assert.strictEqual(isSemverOutdated('latest', '9.9.9'), false);
  });

  test('Should detect and deduplicate circular file imports', () => {
    const graph: CodebaseGraph = {
      entities: new Map([
        ['a.ts::file::a.ts', { id: 'a.ts::file::a.ts', name: 'a.ts', kind: 'file', filePath: 'a.ts', startLine: 1, endLine: 5, isExported: false }],
        ['b.ts::file::b.ts', { id: 'b.ts::file::b.ts', name: 'b.ts', kind: 'file', filePath: 'b.ts', startLine: 1, endLine: 5, isExported: false }],
        ['c.ts::file::c.ts', { id: 'c.ts::file::c.ts', name: 'c.ts', kind: 'file', filePath: 'c.ts', startLine: 1, endLine: 5, isExported: false }],
      ]),
      edges: [
        { from: 'a.ts::file::a.ts', to: 'b.ts::file::b.ts', kind: 'import', filePath: 'a.ts', line: 1 },
        { from: 'b.ts::file::b.ts', to: 'a.ts::file::a.ts', kind: 'import', filePath: 'b.ts', line: 1 },
        { from: 'c.ts::file::c.ts', to: 'a.ts::file::a.ts', kind: 'import', filePath: 'c.ts', line: 1 },
      ],
      fileCount: 3,
      scannedAt: new Date(),
    };

    const cycles = findCircularDependencies(graph);
    assert.strictEqual(cycles.length, 1);
    assert.deepStrictEqual(cycles[0], ['a.ts', 'b.ts', 'a.ts']);
  });
});
