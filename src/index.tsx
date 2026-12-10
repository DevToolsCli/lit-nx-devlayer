#!/usr/bin/env bun
import { CommanderError } from 'commander';
import { emitError } from './cli/output.ts';
import { buildProgram } from './cli/program.ts';
import { EXIT_USAGE } from './core/types.ts';

async function main(): Promise<void> {
  const program = buildProgram();
  program.exitOverride();

  try {
    await program.parseAsync(process.argv);
  } catch (err) {
    if (err instanceof CommanderError) {
      if (err.code === 'commander.helpDisplayed' || err.code === 'commander.version') {
        process.exit(0);
      }
      process.exit(err.exitCode || EXIT_USAGE);
    }
    const json = process.argv.includes('--json');
    const code = emitError({ json }, err);
    process.exit(code);
  }
}

void main();
