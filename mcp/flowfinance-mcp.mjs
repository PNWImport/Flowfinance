#!/usr/bin/env node
// FlowFinance MCP server (stdio). Reads an encrypted FlowFinance V3 backup and serves it to a local MCP
// client such as LM Studio, or an Ollama front end such as ollmcp or Open WebUI.
//
//   FLOWFINANCE_PASSPHRASE=... node mcp/flowfinance-mcp.mjs --backup ~/flowfinance-v3-backup.json [--allow-writes] [--out file]
//
// The passphrase comes only from the environment, never from the model. Nothing is sent anywhere by this
// process; stdout carries MCP messages to the client that started it, and logs go to stderr.
import { readFile, writeFile, rename, access } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { decryptBackup, encryptBackup } from '../v3/dist/backup.js';
import { createFlowFinanceServer } from './tools.mjs';

const USAGE = `Usage: FLOWFINANCE_PASSPHRASE=<passphrase> flowfinance-mcp --backup <file> [--allow-writes] [--out <file>]

  --backup <file>   Encrypted backup from FlowFinance V3 (Import & backup → Download encrypted backup).
                    Also read from FLOWFINANCE_BACKUP.
  --allow-writes    Register add_transaction, update_transaction and set_budget. Off by default.
  --out <file>      Where writes are saved. Default: a new timestamped file beside the backup.
                    Never the backup itself; refuses an existing file.`;

const log = (...m) => console.error('[flowfinance-mcp]', ...m);

export async function main(argv = process.argv.slice(2), env = process.env) {
  const { values } = parseArgs({
    args: argv,
    options: {
      backup: { type: 'string' },
      'allow-writes': { type: 'boolean', default: false },
      out: { type: 'string' },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) {
    console.error(USAGE);
    return null;
  }
  const backup = values.backup ?? env.FLOWFINANCE_BACKUP;
  const pass = env.FLOWFINANCE_PASSPHRASE;
  if (!backup || !pass)
    throw new Error(
      `${!backup ? 'No backup file given.' : 'FLOWFINANCE_PASSPHRASE is not set.'}\n\n${USAGE}`
    );

  const input = resolve(backup);
  let current;
  try {
    current = await decryptBackup(await readFile(input, 'utf8'), pass);
  } catch (e) {
    // WebCrypto reports a failed decryption as an OperationError with a generic message.
    if (e?.name === 'OperationError')
      throw new Error('Could not decrypt the backup: wrong passphrase, or the file is damaged.');
    if (e?.code === 'ENOENT') throw new Error(`No file at ${input}.`);
    throw e;
  }
  const allowWrites = values['allow-writes'];
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const out = resolve(
    values.out ?? join(dirname(input), `${basename(input, extname(input))}.agent-${stamp}.json`)
  );
  if (allowWrites) {
    if (out === input) throw new Error('--out must not be the backup you are reading from.');
    if (
      await access(out).then(
        () => true,
        () => false
      )
    )
      throw new Error(`${out} already exists; choose another --out.`);
  }

  const server = createFlowFinanceServer({
    read: () => current,
    allowWrites,
    async write(next) {
      const text = await encryptBackup(next, pass);
      const tmp = `${out}.tmp`;
      await writeFile(tmp, text, { mode: 0o600 });
      await rename(tmp, out); // the file is either the previous complete backup or the new one
      current = next;
      return out;
    },
  });
  await server.connect(new StdioServerTransport());
  log(
    `serving ${current.accounts.length} accounts and ${current.entries.length} entries from ${input}`
  );
  log(
    allowWrites
      ? `writes enabled; changes are saved to ${out}`
      : 'read-only (start with --allow-writes to enable changes)'
  );
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  main().catch((e) => {
    log(e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
}
