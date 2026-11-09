import type { Env } from '../src/lib/env.ts'
import process from 'node:process'

export const TEST_ENV: Record<keyof Env, string> = {
  NODE_ENV: 'test',
  PORT: '3100',
  LOG_LEVEL: 'warn',
  POSTGRES_USER: process.env.POSTGRES_USER ?? 'sonar',
  POSTGRES_PASSWORD: process.env.POSTGRES_PASSWORD ?? 'sonar',
  POSTGRES_HOST: process.env.POSTGRES_HOST ?? 'localhost',
  POSTGRES_PORT: process.env.POSTGRES_PORT ?? '5437',
  POSTGRES_DB: 'sonar_test',
  BASE_URL: 'http://localhost:5175',
  CLIENT_IP_HEADER: '',
  AUTH_SECRET: 'integration-tests-secret-not-used-for-anything-real',
  LOG_INGEST_TOKENS: 'apps:test-token-apps,ops:test-token-ops',
  INBOX_APP_KEYS: 'reviu:test-key-reviu,kinora:test-key-kinora',
  LOG_RETENTION_DAYS: '14',
  ERROR_RETENTION_DAYS: '90',
  TRAFFIC_RETENTION_DAYS: '180',
  UPTIME_RETENTION_DAYS: '90',
  METRICS_RETENTION_DAYS: '30',
  WEB_DIST_DIR: '',
  GOOGLE_SERVICE_ACCOUNT_JSON: '',
}
