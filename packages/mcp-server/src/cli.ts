import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { createSrijikaMcpServer } from './server';
import { serverArguments } from './profiles';

async function main(): Promise<void> {
  const server = createSrijikaMcpServer(serverArguments(process.argv.slice(2)));
  const transport = new StdioServerTransport(process.stdin, process.stdout, {
    maxBufferSize: 8 * 1024 * 1024,
  });
  await server.connect(transport);
  console.error('Srijika CLI-first and Studio MCP server ready on stdio');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Srijika MCP server failed');
  process.exitCode = 1;
});
