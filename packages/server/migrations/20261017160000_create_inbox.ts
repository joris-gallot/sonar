import type { Knex } from 'knex'

// Feedback and crash reports sent by the apps, matching src/db/schemas/inbox.ts.
export async function up(knex: Knex): Promise<void> {
  // One row per feedback, or per crash group (same app and fingerprint).
  await knex.schema.createTable('inbox_item', (t) => {
    t.bigIncrements('id')
    t.text('app').notNullable()
    // Feedback is a bug report or a feature request.
    t.text('kind').notNullable().checkIn(['bug', 'feature', 'crash'])
    t.text('status').notNullable().defaultTo('new').checkIn(['new', 'handled', 'ignored'])
    t.text('title').notNullable()
    t.text('fingerprint')
    t.integer('count').notNullable().defaultTo(1)
    t.specificType('app_versions', 'text[]').notNullable().defaultTo('{}')
    t.jsonb('kaneo_task')
    t.timestamp('first_seen_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    t.timestamp('last_seen_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    t.index(['status', 'last_seen_at'], 'inbox_item_status_last_seen_idx')
  })
  await knex.raw('CREATE UNIQUE INDEX inbox_item_crash_group_idx ON inbox_item (app, fingerprint) WHERE fingerprint IS NOT NULL')

  // Every submission as sent; crash groups keep their latest ones only.
  await knex.schema.createTable('inbox_report', (t) => {
    t.bigIncrements('id')
    t.bigInteger('item_id').notNullable().references('id').inTable('inbox_item').onDelete('CASCADE')
    t.timestamp('received_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    t.jsonb('payload').notNullable()
    t.index(['item_id', 'received_at'], 'inbox_report_item_received_idx')
  })
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('inbox_report').dropTableIfExists('inbox_item')
}
