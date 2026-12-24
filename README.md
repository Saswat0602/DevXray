# DevXray: Codebase Health & Intelligence for VS Code

**DevXray** is a VS Code extension that maps your TypeScript/JavaScript project as a live dependency graph. It surfaces dead code, dependency risks, circular imports, performance anti-patterns, runtime variable timelines, and AI answers grounded in your codebase structure.

![DevXray Icon](./icon.png)

## Features

### Codebase Explorer
Builds a navigable tree of folders, files, classes, scoped class methods, functions, interfaces, types, and enums with inbound/outbound dependency inspection. Supports static imports, dynamic `import()`, re-exports, `export default`, CommonJS `require()`, and `@/` / `~/` path aliases.

### Dead Code Hunter
Identifies entities with zero inbound references while honoring configurable recursive glob entry points and ignore lists. Deleting an unused symbol targets its exact AST range after confirmation.

### Dependency Detective
Cross-references `package.json` (`dependencies` and `devDependencies`) with the live codebase graph and the npm registry:
- Bounded concurrent npm lookups with request timeouts and TTL caching (transient failures are retried)
- Prerelease-aware semver comparison (skips `workspace:`, `file:`, `git+`, and URL specs)
- Highlights unused and outdated packages with dependent file lists
- Detects and groups circular file-level import cycles

### Performance Analyzer
Debounced static AST analysis surfaced as VS Code Diagnostics and cached CodeLens badges (avoiding duplicate parses per edit):
- `await` inside loops (`HIGH`)
- Synchronous blocking I/O calls inside `async` functions (`HIGH`)
- Nested loops (`MEDIUM`)

### Debug Variable Tracker
Hooks into VS Code's Debug Adapter Protocol to record tracked variable values with source `file:line` locations across steps and display them in a CSP-hardened timeline webview.

### Ask DevXray (AI Assistant)
Natural-language chat panel backed by a token-bounded, query-ranked snapshot of your project graph. Supports **OpenRouter** (with API key stored in VS Code `SecretStorage`) or local OpenAI-compatible endpoints (Ollama, LM Studio).

### Project Health Dashboard
Unified sidebar view showing a 0–100 Health Score across Performance, Dead Code, and Dependencies, with quick-launch buttons for every DevXray module and cached score hydration on reload.

## Getting Started

1. Open a TypeScript/JavaScript workspace in VS Code.
2. Click the **DevXray** icon in the Activity Bar.
3. Click **Analyze Project** to build the initial codebase graph.
4. *(Optional)* Run **DevXray: Set AI API Key** from the Command Palette (`Cmd+Shift+P` / `Ctrl+Shift+P`) to store an OpenRouter key securely in VS Code `SecretStorage`.

## Commands

| Command | Description |
|---------|-------------|
| `DevXray: Analyze Project` | Scan workspace files, parse ASTs, build graph, and compute health scores |
| `DevXray: Analyze Current File` | Re-index the active file and update performance diagnostics |
| `DevXray: Scan Dependencies` | Check `package.json` against the graph and npm registry |
| `DevXray: Open Dashboard` | Focus the DevXray sidebar dashboard |
| `DevXray: Ask AI` | Open the AI Assistant chat panel |
| `DevXray: Set AI API Key` | Store your OpenRouter API key in VS Code `SecretStorage` |
| `DevXray: Track Variable` | Track the selected variable during debug sessions |
| `DevXray: Show Variable Timeline` | Open the value/location timeline for a tracked variable |

## Configuration

Open VS Code Settings and search for `DevXray`:

- `devxray.excludePatterns`: Glob patterns excluded from scanning and watching.
- `devxray.maxFileSizeKb`: Maximum file size included in analysis (default `500`).
- `devxray.entryPoints`: Glob patterns for entry files ignored by Dead Code Hunter.
- `devxray.ignoredDeadCode`: Entity IDs explicitly ignored by Dead Code Hunter.
- `devxray.enablePerformanceAnalysis`: Toggle live performance diagnostics and CodeLens.
- `devxray.enableDeadCodeDetection`: Toggle dead code detection.
- `devxray.logLevel`: Output channel verbosity (`debug`, `info`, `warn`, `error`).
- `devxray.ai.provider`: `openrouter` or `local`.
- `devxray.ai.model`: Model identifier (e.g., `openai/gpt-4o-mini` or `llama3`).
- `devxray.ai.localEndpoint`: Local OpenAI-compatible completions URL (default `http://127.0.0.1:11434/v1/chat/completions`).
- `devxray.ai.apiKey`: *(Deprecated)* Plain-text fallback — prefer **DevXray: Set AI API Key**.

## Development & Testing

```bash
npm ci
npm run compile      # TypeScript compile
npm run lint         # ESLint checks
npm run pretest      # Compile + lint
npm run test:unit    # Standalone Node unit tests
npm test             # Full VS Code integration test suite
```

## License

MIT License — [Saswat0602/DevXray](https://github.com/Saswat0602/DevXray)
