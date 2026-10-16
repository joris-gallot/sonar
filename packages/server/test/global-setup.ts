import { execSync } from 'node:child_process'
import { resolve } from 'node:path'
import process from 'node:process'
import { Client } from 'pg'
import { TEST_ENV } from './test-env.ts'

export default async function setup(): Promise<void> {
  const admin = new Client({
    user: TEST_ENV.POSTGRES_USER,
    password: TEST_ENV.POSTGRES_PASSWORD,
    host: TEST_ENV.POSTGRES_HOST,
    port: Number(TEST_ENV.POSTGRES_PORT),
    database: 'postgres',
  })
  await admin.connect()
  await admin.query(`DROP DATABASE IF EXISTS ${TEST_ENV.POSTGRES_DB} WITH (FORCE)`)
  await admin.query(`CREATE DATABASE ${TEST_ENV.POSTGRES_DB}`)
  await admin.end()

  execSync('pnpm migrate latest', {
    cwd: resolve(import.meta.dirname, '..'),
    stdio: 'inherit',
    env: { ...process.env, ...TEST_ENV },
  })
}
