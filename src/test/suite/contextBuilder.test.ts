import * as assert from 'assert';
import { ContextBuilder } from '../../analyzer/ai/contextBuilder';
import { GraphStore } from '../../core/graphStore';
import { CodebaseGraph } from '../../core/types/Dependency';

suite('Context Builder Test Suite', () => {
  test('Should handle missing graph', () => {
    const store = new GraphStore();
    assert.strictEqual(
      ContextBuilder.buildContext(store),
      'Context: No codebase graph available.',
    );
  });

  test('Should correctly serialize an empty graph', () => {
    const store = new GraphStore();
    const mockGraph: CodebaseGraph = {
      entities: new Map(),
      edges: [],
      fileCount: 0,
      scannedAt: new Date(),
    };
    store.setGraph(mockGraph);

    const markdown = ContextBuilder.buildContext(store);
    assert.ok(markdown.includes('## Codebase Context'));
    assert.ok(markdown.includes('Total Files: 0, Total Entities: 0, Total Edges: 0'));
  });

  test('Should format files, notable entities, and cross-file edges', () => {
    const store = new GraphStore();

    const mockGraph: CodebaseGraph = {
      entities: new Map([
        ['a.ts::file::a.ts', { id: 'a.ts::file::a.ts', name: 'a.ts', kind: 'file', filePath: 'a.ts', startLine: 1, endLine: 10, isExported: false }],
        ['a.ts::function::myFunc', { id: 'a.ts::function::myFunc', name: 'myFunc', kind: 'function', filePath: 'a.ts', startLine: 2, endLine: 5, isExported: true }],
        ['b.ts::file::b.ts', { id: 'b.ts::file::b.ts', name: 'b.ts', kind: 'file', filePath: 'b.ts', startLine: 1, endLine: 8, isExported: false }],
      ]),
      edges: [
        { from: 'a.ts::file::a.ts', to: 'a.ts::function::myFunc', kind: 'reference', filePath: 'a.ts', line: 1 },
        { from: 'b.ts::file::b.ts', to: 'a.ts::file::a.ts', kind: 'import', filePath: 'b.ts', line: 1 },
      ],
      fileCount: 2,
      scannedAt: new Date(),
    };

    store.setGraph(mockGraph);
    const markdown = ContextBuilder.buildContext(store);

    assert.ok(markdown.includes('- **a.ts**'));
    assert.ok(markdown.includes('`myFunc` (function)'));
    assert.ok(markdown.includes('b.ts -> a.ts (via import)'));
    assert.ok(!markdown.includes('a.ts -> a.ts'));
  });

  test('Should prioritize query matches and enforce context budget', () => {
    const store = new GraphStore();
    const entities = new Map();

    for (let i = 0; i < 20; i++) {
      const file = `src/module${i}.ts`;
      entities.set(`${file}::file::module${i}.ts`, {
        id: `${file}::file::module${i}.ts`,
        name: `module${i}.ts`,
        kind: 'file',
        filePath: file,
        startLine: 1,
        endLine: 20,
        isExported: false,
      });
    }
    entities.set('src/auth/login.ts::file::login.ts', {
      id: 'src/auth/login.ts::file::login.ts',
      name: 'login.ts',
      kind: 'file',
      filePath: 'src/auth/login.ts',
      startLine: 1,
      endLine: 30,
      isExported: false,
    });
    entities.set('src/auth/login.ts::function::verifyToken', {
      id: 'src/auth/login.ts::function::verifyToken',
      name: 'verifyToken',
      kind: 'function',
      filePath: 'src/auth/login.ts',
      startLine: 5,
      endLine: 15,
      isExported: true,
    });

    store.setGraph({
      entities,
      edges: [],
      fileCount: 21,
      scannedAt: new Date(),
    });

    const markdown = ContextBuilder.buildContext(store, {
      query: 'verifyToken auth',
      maxChars: 350,
    });

    assert.ok(markdown.includes('src/auth/login.ts'));
    assert.ok(markdown.includes('verifyToken'));
    assert.ok(markdown.includes('omitted to fit context budget'));
  });
});
