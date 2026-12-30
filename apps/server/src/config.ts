import { resolve } from 'node:path';
import { z } from 'zod';

const zEnv = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  APP_NAME: z.string().trim().min(1).max(60).default('RackPlanner'),
  SOURCE_URL: z.url().default('https://github.com/jesse-jens/rackplanner'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(0).max(65_535).default(3000),
  DATA_DIR: z.string().default(resolve(import.meta.dirname, '../../../data')),
});

export interface Config {
  mode: 'development' | 'test' | 'production';
  appName: string;
  sourceUrl: string;
  host: string;
  port: number;
  dataDir: string;
  webDir: string;
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = zEnv.parse(env);
  return {
    mode: parsed.NODE_ENV,
    appName: parsed.APP_NAME,
    sourceUrl: parsed.SOURCE_URL,
    host: parsed.HOST,
    port: parsed.PORT,
    dataDir: resolve(parsed.DATA_DIR),
    webDir: resolve(import.meta.dirname, '../../web/dist'),
  };
}
