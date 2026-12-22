import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';

// Use the installed Pi CLI so the test exercises package discovery and session replacement.
test('switch, preserve context, and clean up only empty sessions', { timeout: 30000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pi-cd-'));
  const pi = spawn('pi --offline --mode rpc -e .', {
    shell: true,
    env: { ...process.env, PI_CODING_AGENT_DIR: dir },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const exited = once(pi, 'exit');
  t.after(async () => {
    pi.stdin.end();
    await exited;
    await rm(dir, { recursive: true, force: true });
  });
  const lines = createInterface({ input: pi.stdout })[Symbol.asyncIterator]();
  let sequence = 0;
  async function send(type, args = {}) {
    const id = String(++sequence);
    pi.stdin.write(JSON.stringify({ id, type, ...args }) + '\n');
    for (;;) {
      const line = await lines.next();
      assert(!line.done, 'Pi exited before responding');
      const event = JSON.parse(line.value);
      if (event.type === 'extension_error') assert.fail(event.error);
      if (event.type !== 'response' || event.id !== id) continue;
      assert(event.success, event.error);
      return event.data;
    }
  }

  const { commands } = await send('get_commands');
  assert(commands.some(c => c.name === 'cd'));
  async function cd(path) {
    const before = await send('get_state');
    await send('prompt', { message: `/cd ${path}` });
    const after = await send('get_state');
    assert.notEqual(after.sessionId, before.sessionId);
    return after.sessionFile;
  }

  const empty = await cd('extensions');
  assert(existsSync(empty));
  const saved = await cd('..');
  assert(!existsSync(empty));
  await send('bash', { command: 'pwd' });
  const history = await send('get_messages');
  assert(history.messages.length > 0);
  const kept = await cd('-k extensions');
  assert.deepEqual(await send('get_messages'), history);
  assert.match((await send('bash', { command: 'pwd' })).output, /extensions\s*$/);
  const named = await cd('..');
  assert.equal((await send('get_state')).messageCount, 0);
  await send('set_session_name', { name: 'Keep this session' });
  const last = await cd('extensions');
  pi.stdin.end();
  await exited;
  assert(!existsSync(last));
  for (const path of [saved, kept, named]) assert(existsSync(path));
});
