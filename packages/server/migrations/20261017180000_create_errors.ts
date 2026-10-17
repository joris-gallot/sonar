import type { Knex } from 'knex'

// Sentry-compatible error ingest, matching src/db/schemas/errors.ts.
export async function up(knex: Knex): Promise<void> {
  // One per DSN: the id and public key are the DSN's path and username.
  await knex.schema.createTable('error_project', (t) => {
    t.increments('id')
    t.text('name').notNullable().unique()
    t.text('public_key').notNullable().unique()
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
  })

  await knex.schema.createTable('error_event', (t) => {
    t.bigIncrements('id')
    t.integer('project_id').notNullable().references('id').inTable('error_project').onDelete('CASCADE')
    // The SDK's id: a retried envelope is stored once.
    t.text('event_id').notNullable()
    t.timestamp('received_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    t.timestamp('ts', { useTz: true }).notNullable()
    t.text('level').notNullable()
    t.text('title').notNullable()
    t.text('culprit')
    t.text('platform')
    t.text('release')
    t.text('environment')
    t.text('transaction')
    t.text('request_id')
    t.text('trace_id')
    t.jsonb('tags').notNullable().defaultTo('{}')
    t.jsonb('payload').notNullable()
    t.unique(['project_id', 'event_id'])
    t.index(['project_id', 'received_at'], 'error_event_project_received_idx')
    t.index(['received_at'], 'error_event_received_idx')
    t.index(['request_id'], 'error_event_request_idx')
  })
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('error_event').dropTableIfExists('error_project')
}
