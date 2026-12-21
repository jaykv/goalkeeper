/**
 * What goalkeeper lets a remote agent use, as the frontend tools of AG-UI: the agent asks, the call runs
 * here. The session's files and commands, sandboxed as for any agent, and what integrations add.
 */
import { createWorkspaceTools, LocalFilesystem, Workspace } from '@mastra/core/workspace';
import { MCPClient } from '@mastra/mcp';
import type { Tool } from '@ag-ui/core';
import { privateSandbox, type Hidden } from '../repos/api.ts';
import type { RunRequest } from '../sessions/api.ts';

const PREFIX = 'mastra_workspace_';
/** An agent far away has no use for these, or no business with them. */
const LEFT_OUT = /(file_stat|mkdir|kill_process|get_process_output)$/;

export interface Toolbox {
  tools: Tool[];
  has(name: string): boolean;
  /** Runs one, after the session's rules have had their say. */
  run(call: { id: string; name: string; input: unknown }, onOutput: (text: string) => void): Promise<{ text: string; failed?: boolean }>;
  close(): Promise<void>;
}

const schemaOf = (tool: any): unknown => tool.inputSchema?.['~standard']?.jsonSchema?.input?.({ target: 'draft-07' }) ?? { type: 'object', properties: {} };

const textOf = (result: any): { text: string; failed?: boolean } => {
  if (typeof result === 'string') return { text: result };
  if (Array.isArray(result?.content)) return { text: result.content.flatMap((c: any) => (c.type === 'text' ? [c.text] : [`(${c.type})`])).join('\n'), failed: !!result.isError };
  return { text: JSON.stringify(result) ?? '', failed: !!result?.error };
};

export async function toolbox(request: RunRequest, files: boolean, hidden: Hidden | undefined): Promise<Toolbox> {
  const { session, readOnly, toolHooks, signal } = request;
  const own = new Map<string, { tool: any; workspace?: Workspace }>();
  let workspace: Workspace | undefined;
  if (files) {
    workspace = new Workspace({
      id: `session-${session.id}`,
      filesystem: new LocalFilesystem({ basePath: session.workdir, readOnly }),
      // A command can write whatever its session may only read.
      ...(!readOnly && { sandbox: await privateSandbox({ workingDirectory: session.workdir, env: { PATH: process.env.PATH ?? '', ...request.env } }, hidden) }),
    });
    await workspace.init();
    for (const [name, tool] of Object.entries(await createWorkspaceTools(workspace))) if (!LEFT_OUT.test(name)) own.set(name.replace(PREFIX, ''), { tool, workspace });
  }
  const servers = Object.entries(request.tools);
  const mcp = servers.length
    ? new MCPClient({
        id: `session-${session.id}`,
        timeout: 30 * 60_000,
        servers: Object.fromEntries(servers.map(([name, { command, args, env, url, headers }]) => [name, url ? { url: new URL(url), requestInit: { headers, redirect: 'error' as const } } : { command, args, env }])),
      })
    : undefined;
  if (mcp) for (const [name, tool] of Object.entries(await mcp.listTools())) own.set(name, { tool });

  return {
    tools: [...own].map(([name, { tool }]) => ({ name, description: tool.description ?? '', parameters: schemaOf(tool) as Tool['parameters'] })),
    has: name => own.has(name),
    async run({ id, name, input: given }, onOutput) {
      const { tool, workspace: at } = own.get(name)!;
      // Rules know the tools by the names goalkeeper's own agent uses.
      const known = at ? `${PREFIX}${name}` : name;
      let input = given;
      try {
        const said = await toolHooks?.before({ tool: known, input });
        if (said?.deny) return { text: `Blocked: ${said.deny}`, failed: true };
        input = said?.input ?? input;
        const writer = {
          write: async () => {},
          custom: async (chunk: { type: string; data?: { output?: string } }) => {
            if (/^data-sandbox-std(out|err)$/.test(chunk.type) && chunk.data?.output) onOutput(chunk.data.output);
          },
        };
        const done = textOf(await tool.execute(input, { workspace: at, writer, abortSignal: signal, agent: { toolCallId: id } }));
        const after = await toolHooks?.after({ tool: known, input, output: done.text });
        return after?.feedback ? { ...done, text: `${done.text}\n\n${after.feedback}` } : done;
      } catch (error) {
        return { text: (error as Error).message, failed: true };
      }
    },
    async close() {
      await mcp?.disconnect();
      await workspace?.destroy();
    },
  };
}
