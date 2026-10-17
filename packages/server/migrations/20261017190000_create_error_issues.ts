import type { Knex } from 'knex'

// Error events grouped into issues, matching `errorIssue` in src/db/schemas/errors.ts.
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('error_issue', (t) => {
    t.bigIncrements('id')
    t.integer('project_id').notNullable().references('id').inTable('error_project').onDelete('CASCADE')
    t.text('fingerprint').notNullable()
    t.text('status').notNullable().defaultTo('unresolved').checkIn(['unresolved', 'resolved', 'ignored'])
    t.text('title').notNullable()
    t.text('culprit')
    t.text('level').notNullable()
    t.integer('count').notNullable().defaultTo(1)
    t.specificType('releases', 'text[]').notNullable().defaultTo('{}')
    t.timestamp('first_seen_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    t.timestamp('last_seen_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    t.timestamp('resolved_at', { useTz: true })
    t.unique(['project_id', 'fingerprint'])
    t.index(['status', 'last_seen_at'], 'error_issue_status_last_seen_idx')
  })

  await knex.schema.alterTable('error_event', (t) => {
    t.bigInteger('issue_id').references('id').inTable('error_issue').onDelete('CASCADE')
    t.index(['issue_id', 'received_at'], 'error_event_issue_received_idx')
  })

  // Events stored before grouping existed get one issue per title and culprit.
  await knex.raw(`
    INSERT INTO error_issue (project_id, fingerprint, title, culprit, level, count, releases, first_seen_at, last_seen_at)
    SELECT project_id, 'legacy:' || md5(title || coalesce(culprit, '')), min(title), min(culprit), min(level), count(*),
      coalesce(array_agg(DISTINCT release) FILTER (WHERE release IS NOT NULL), '{}'), min(received_at), max(received_at)
    FROM error_event GROUP BY project_id, title, culprit
  `)
  await knex.raw(`
    UPDATE error_event e SET issue_id = i.id FROM error_issue i
    WHERE i.project_id = e.project_id AND i.fingerprint = 'legacy:' || md5(e.title || coalesce(e.culprit, ''))
  `)
  await knex.raw('ALTER TABLE error_event ALTER COLUMN issue_id SET NOT NULL')
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('error_event', (t) => {
    t.dropColumn('issue_id')
  })
  await knex.schema.dropTable('error_issue')
}
