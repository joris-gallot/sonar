import type { Knex } from 'knex'
import { resolve } from 'node:path'
import process from 'node:process'
import knex from 'knex'
import { env } from '../src/lib/env.ts'
import { logger } from '../src/lib/logger.ts'

const config: Knex.Config = {
  client: 'pg',
  connection: {
    password: env.POSTGRES_PASSWORD,
    host: env.POSTGRES_HOST,
    port: env.POSTGRES_PORT,
    user: env.POSTGRES_USER,
    database: env.POSTGRES_DB,
  },
  migrations: {
    directory: resolve(import.meta.dirname, '../migrations'),
    loadExtensions: ['.ts'],
  },
}

const migratorConfig = { extension: 'ts', disableMigrationsListValidation: true }

const client = knex(config)

async function run(args: string[]): Promise<void> {
  const [command = 'latest', name] = args
  switch (command) {
    case 'latest':
      await client.migrate.latest(migratorConfig)
      logger.info('migrated to latest')
      return
    case 'rollback':
      await client.migrate.rollback(migratorConfig)
      logger.info('rolled back last batch')
      return
    case 'make':
      if (!name)
        throw new Error('Usage: pnpm migrate make <name>')
      logger.info(`created ${await client.migrate.make(name, migratorConfig)}`)
      return
    case 'unlock':
      await client.migrate.forceFreeMigrationsLock(migratorConfig)
      logger.info('migrations lock released')
      return
    default:
      throw new Error(`Unknown command "${command}" (latest, rollback, make, unlock)`)
  }
}

run(process.argv.slice(2))
  .then(() => client.destroy())
  .catch(async (err) => {
    logger.error({ err }, 'migration failed')
    await client.destroy()
    process.exit(1)
  })
