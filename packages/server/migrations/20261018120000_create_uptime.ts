import type { Knex } from 'knex'

// Uptime checks, matching src/db/schemas/uptime.ts.
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('uptime_check', (t) => {
    t.increments('id')
    t.text('name').notNullable().unique()
    t.text('url').notNullable()
    t.integer('interval_seconds').notNullable()
    t.integer('timeout_seconds').notNullable()
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    // pending until the first confirmed result, then up / degraded / down.
    t.text('status').notNullable().defaultTo('pending')
    t.timestamp('status_since', { useTz: true })
    // Consecutive results with the same outcome: a failure is confirmed on the second one.
    t.text('streak_status')
    t.integer('streak').notNullable().defaultTo(0)
    t.timestamp('streak_since', { useTz: true })
    t.timestamp('last_checked_at', { useTz: true })
  })

  await knex.schema.createTable('uptime_result', (t) => {
    t.bigIncrements('id')
    t.integer('check_id').notNullable().references('id').inTable('uptime_check').onDelete('CASCADE')
    t.timestamp('ts', { useTz: true }).notNullable()
    t.text('status').notNullable()
    t.integer('response_ms')
    t.integer('http_status')
    t.text('error')
    // The statuses a healthcheck reported per service ({ db: 'ok', redis: 'degraded' }).
    t.jsonb('services')
    t.index(['check_id', 'ts'], 'uptime_result_check_ts_idx')
  })

  // Confirmed periods of degraded or down; ended_at null while it lasts.
  await knex.schema.createTable('uptime_incident', (t) => {
    t.bigIncrements('id')
    t.integer('check_id').notNullable().references('id').inTable('uptime_check').onDelete('CASCADE')
    t.text('status').notNullable()
    t.timestamp('started_at', { useTz: true }).notNullable()
    t.timestamp('ended_at', { useTz: true })
    t.text('error')
    t.index(['check_id', 'started_at'], 'uptime_incident_check_started_idx')
  })
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('uptime_incident').dropTableIfExists('uptime_result').dropTableIfExists('uptime_check')
}
