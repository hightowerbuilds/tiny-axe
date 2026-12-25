// Tiny Axe's approval tool for Claude Code (`--permission-prompt-tool mcp__tinyaxe__approve`).
//
// Claude starts this as an MCP server over stdio and calls `approve` before any tool use that
// needs permission. Each call is passed to the bridge over a private Unix socket, the bridge
// asks the phone, and the answer comes back the same way. Anything unexpected is a denial.
import { createConnection } from 'node:net';
import { createInterface } from 'node:readline';

const SOCKET = process.env.TINY_AXE_APPROVALS;
const TOKEN = process.env.TINY_AXE_APPROVALS_TOKEN;
const deny = message => ({ behavior: 'deny', message });

function ask(toolName, input, toolUseId) {
  return new Promise(resolve => {
    if (!SOCKET || !TOKEN) return resolve(deny('Tiny Axe approvals are not set up.'));
    let reply = '';
    const socket = createConnection(SOCKET, () => {
      socket.write(JSON.stringify({ token: TOKEN, tool_name: toolName, input, tool_use_id: toolUseId }) + '\n');
    });
    socket.setEncoding('utf8');
    socket.on('data', chunk => { reply += chunk; });
    socket.on('error', () => resolve(deny('The phone could not be asked.')));
    socket.on('close', () => {
      try {
        const answer = JSON.parse(reply);
        resolve(answer.allow
          ? { behavior: 'allow', updatedInput: input }
          : deny(answer.message || 'Denied on the phone.'));
      } catch {
        resolve(deny('The phone could not be asked.'));
      }
    });
  });
}

function send(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
}

const tool = {
  name: 'approve',
  description: 'Asks the person on their phone whether a tool call may run.',
  inputSchema: {
    type: 'object',
    properties: {
      tool_name: { type: 'string' },
      input: { type: 'object' },
      tool_use_id: { type: 'string' },
    },
    required: ['tool_name', 'input'],
  },
};

for await (const line of createInterface({ input: process.stdin })) {
  let msg;
  try { msg = JSON.parse(line); } catch { continue; }
  const { id, method, params } = msg;
  if (id === undefined) continue; // Notifications need no answer.
  if (method === 'initialize') {
    send({ id, result: {
      protocolVersion: params?.protocolVersion ?? '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'tinyaxe', version: '1.0.0' },
    } });
  } else if (method === 'tools/list') {
    send({ id, result: { tools: [tool] } });
  } else if (method === 'tools/call' && params?.name === 'approve') {
    // Answered whenever the phone decides; other messages keep flowing meanwhile.
    const args = params.arguments ?? {};
    void ask(args.tool_name, args.input ?? {}, args.tool_use_id)
      .then(answer => send({ id, result: { content: [{ type: 'text', text: JSON.stringify(answer) }] } }));
  } else if (method === 'ping') {
    send({ id, result: {} });
  } else {
    send({ id, error: { code: -32601, message: 'Unknown method' } });
  }
}
