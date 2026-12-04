// How vet checks goalkeeper. See https://github.com/mach5apps/vet#readme.
// The screens run against test/vet/server.ts: real server and integrations, scripted agent.
import { defineConfig } from '@mach5apps/vet';

const screen = (route: string, file: string, ...steps: string[]) => ({ route, file, steps });

export default defineConfig({
  platforms: ['web'],
  sources: ['packages', 'integrations'],
  aliases: { '@goalkeeper/sdk/': 'packages/sdk/src/' },
  global: ['package.json', 'vet.config.ts', 'tsconfig.json', 'pnpm-lock.yaml', 'packages/web/vite.config.ts'],
  typecheck: ['node_modules/.bin/tsc', '--noEmit'],
  tests: { files: ['test/**/*.test.ts'], command: ['node_modules/.bin/vitest', 'run'] },
  web: { command: ['node_modules/.bin/tsx', 'test/vet/server.ts', '{port}'], port: Number(process.env.VET_PORT) || 5399 },
  viewport: { width: 1440, height: 900 },
  screens: {
    home: screen('/', 'integrations/sessions/web.tsx', 'see "What should we work on?"', 'see "Uptime Bot"'),
    session: screen('/', 'integrations/sessions/web.tsx', 'tap "Add a health check"', 'see "12 tests pass"'),
    bots: screen('/bots', 'integrations/bots/web.tsx', 'see "The service stays up"'),
    bot: screen('/bots', 'integrations/bots/web.tsx', 'tap "The service stays up"', 'see "How you know"'),
    'new-bot': screen('/bots/new', 'integrations/bots/web.tsx', 'see "Describe the outcome it owns"'),
    'needs-you': screen('/needs-you', 'integrations/needs-you/web.tsx', 'see "Needs you"'),
    search: screen('/search', 'integrations/search/web.tsx', 'see "Search"'),
    wiki: screen('/wiki', 'integrations/wiki/web.tsx', 'see "No wiki yet"'),
    automations: screen('/automations', 'integrations/automations/web.tsx', 'see "Add automation"'),
    repositories: screen('/settings/repos', 'integrations/repos/web.tsx', 'see "Add repository"'),
    knowledge: screen('/settings/knowledge', 'integrations/knowledge/web.tsx', 'see "Add"'),
    secrets: screen('/settings/secrets', 'integrations/secrets/web.tsx', 'see "Save"'),
    integrations: screen('/settings/integrations', 'integrations/integrations-manager/web.tsx', 'see "Slack notices"'),
    editor: screen('/', 'integrations/session-editor/web.tsx', 'tap "Add a health check"', 'tap "Editor"', 'see "Save"'),
    code: screen('/', 'integrations/session-code/web.tsx', 'tap "Add a health check"', 'tap "Code"', 'see "health"'),
    recordings: screen('/', 'integrations/browser-use/web.tsx', 'tap "Add a health check"', 'tap "Recordings"', 'see "Nothing recorded"'),
    triggers: screen('/settings/github', 'integrations/github-triggers/web.tsx', 'see "Checked every five minutes"'),
    models: screen('/settings/models', 'integrations/providers/web.tsx', 'see "Test & save"'),
    board: screen('/board', 'integrations/board/web.tsx', 'see "www is live"', 'see "Needs you: Review: Add a health check"'),
    channel: screen('/board/deploys', 'integrations/board/web.tsx', 'tap "Reply"', 'see "Thread in #deploys"'),
    dreams: screen('/dreams', 'integrations/dreams/web.tsx', 'see "No measure is set"'),
    memory: screen('/dreams', 'integrations/dreams/web.tsx', 'tap "memory"', 'see "The suite has 12 tests"'),
    configure: screen('/settings/integrations', 'integrations/integrations-manager/web.tsx', 'tap "Configure OpenTelemetry"', 'see "Save and reload"'),
    projects: screen('/projects', 'integrations/projects/web.tsx', 'see "Create project"'),
    provenance: screen('/provenance', 'integrations/provenance/web.tsx', 'see "Intact:"'),
    principles: screen('/principles', 'integrations/principles/web.tsx', 'see "Agents cannot change these"'),
    plugins: screen('/settings/plugins', 'integrations/agent-plugins/web.tsx', 'see "agent-plugins.org format"'),
    artifacts: screen('/artifacts', 'integrations/artifacts/web.tsx', 'see "Ask an agent for a report"'),
    panel: screen('/', 'integrations/generative-ui/web.tsx', 'tap "Add a health check"', 'see "Run again"'),
    help: screen('/help', 'integrations/help/web.tsx', 'see "Give a Bot a goal"'),
  },
  flows: 'flows',
});
