// Seals and opens packets with the phone's own protocol code, so the Elixir bridge is checked
// against TweetNaCl itself. Reads one JSON request on stdin and prints one wire string or JSON.
import { randomBytes } from 'node:crypto';
import { open, seal } from '../../../src/protocol.ts';

let input = '';
for await (const chunk of process.stdin) input += chunk;
const { op, key, wire, packet } = JSON.parse(input);
if (op === 'seal') process.stdout.write(seal(packet, key, randomBytes(24)));
else process.stdout.write(JSON.stringify(open(wire, key)));
