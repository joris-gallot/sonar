import type { Knex } from 'knex'

export async function up(knex: Knex): Promise<void> {
  // Instance-wide settings as JSON values (e.g. the Telegram channel).
  await knex.schema.createTable('setting', (t) => {
    t.text('key').primary()
    t.jsonb('value').notNullable()
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
  })

  await knex.schema.createTable('alert_rule', (t) => {
    t.text('id').primary()
    t.text('name').notNullable()
    t.boolean('enabled').notNullable().defaultTo(true)
    // threshold: at least `threshold` matching logs within the window. silence: no matching log within the window.
    t.text('kind').notNullable().checkIn(['threshold', 'silence'])
    t.jsonb('filters').notNullable().defaultTo('{}')
    t.integer('threshold').notNullable().defaultTo(1)
    t.integer('window_minutes').notNullable()
    t.integer('cooldown_minutes').notNullable().defaultTo(0)
    t.timestamp('last_fired_at', { useTz: true })
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
  })

  await knex.schema.createTable('alert_event', (t) => {
    t.bigIncrements('id')
    // Kept when the rule is deleted: the history stays readable through rule_name.
    t.text('rule_id').references('id').inTable('alert_rule').onDelete('SET NULL')
    t.text('rule_name').notNullable()
    t.text('kind').notNullable().checkIn(['threshold', 'silence', 'recovery'])
    t.timestamp('fired_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    t.text('summary').notNullable()
    t.jsonb('sample')
    t.boolean('delivered').notNullable()
    t.text('error')
    t.index(['fired_at'], 'alert_event_fired_at_idx')
  })
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('alert_event').dropTableIfExists('alert_rule').dropTableIfExists('setting')
}
