import type { Knex } from 'knex'

// Better Auth api-key plugin table, matching `apikey` in src/db/schemas/auth.ts.
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('apikey', (t) => {
    t.text('id').primary()
    t.text('config_id').notNullable().defaultTo('default')
    t.text('name')
    t.text('start')
    t.text('prefix')
    t.text('key').notNullable()
    t.text('reference_id').notNullable().references('id').inTable('user').onDelete('CASCADE')
    t.integer('refill_interval')
    t.integer('refill_amount')
    t.timestamp('last_refill_at', { useTz: true })
    t.boolean('enabled').defaultTo(true)
    t.boolean('rate_limit_enabled').defaultTo(true)
    t.integer('rate_limit_time_window').defaultTo(86400000)
    t.integer('rate_limit_max').defaultTo(10)
    t.integer('request_count').defaultTo(0)
    t.integer('remaining')
    t.timestamp('last_request', { useTz: true })
    t.timestamp('expires_at', { useTz: true })
    t.timestamp('created_at', { useTz: true }).notNullable()
    t.timestamp('updated_at', { useTz: true }).notNullable()
    t.text('permissions')
    t.text('metadata')
    t.index(['config_id'], 'apikey_config_id_idx')
    t.index(['reference_id'], 'apikey_reference_id_idx')
    t.index(['key'], 'apikey_key_idx')
  })
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable('apikey')
}
