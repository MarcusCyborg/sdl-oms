import type { Client } from 'pg';

export function testDbTarget(env?: NodeJS.ProcessEnv): {
  connectionString: string;
  expected: { port: number; database: string; dataDirectory: string };
  host: string;
};
export function connectTestDb(env?: NodeJS.ProcessEnv): Promise<Client>;
export function verifyTestDb(client: Pick<Client, 'query'>, target: ReturnType<typeof testDbTarget>): Promise<void>;
export function testWebUrl(env?: NodeJS.ProcessEnv): string;
