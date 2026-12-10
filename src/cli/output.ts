import { CliError, EXIT_ERROR } from '../core/types.ts';

export interface OutputOpts {
  json?: boolean;
}

export function emitJson(data: unknown): void {
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
}

export function emitError(opts: OutputOpts, err: unknown): number {
  const isCli = err instanceof CliError;
  const code = isCli ? err.code : 'UNEXPECTED_ERROR';
  const message = err instanceof Error ? err.message : String(err);
  const exitCode = isCli ? err.exitCode : EXIT_ERROR;

  if (opts.json) {
    process.stderr.write(
      `${JSON.stringify(
        {
          ok: false,
          error: {
            code,
            message,
            ...(isCli && err.details ? { details: err.details } : {}),
          },
        },
        null,
        2
      )}\n`
    );
  } else {
    process.stderr.write(`Error [${code}]: ${message}\n`);
  }

  return exitCode;
}
