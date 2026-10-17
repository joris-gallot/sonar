import type { Knex } from 'knex'

// Website analytics (pageviews and custom events), matching src/db/schemas/analytics.ts.
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('site', (t) => {
    // A uuid the tracker script carries as data-website-id; settable, so a site can keep its Umami id.
    t.uuid('id').primary()
    t.text('name').notNullable().unique()
    // Hostnames allowed to send for this site; empty means any.
    t.specificType('domains', 'text[]').notNullable().defaultTo('{}')
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
  })

  await knex.schema.createTable('web_event', (t) => {
    t.bigIncrements('id')
    t.uuid('site_id').notNullable().references('id').inTable('site').onDelete('CASCADE')
    t.timestamp('ts', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    // null for a pageview, the event name otherwise.
    t.text('name')
    // Daily-salted hashes: no cookie, and a visitor can't be followed from one day to the next.
    t.text('visitor_id').notNullable()
    // A visit ends after 30 minutes without activity.
    t.text('visit_id').notNullable()
    t.text('hostname')
    t.text('path').notNullable()
    t.text('query')
    t.text('title')
    t.text('referrer_domain')
    t.text('referrer_path')
    t.text('browser')
    t.text('os')
    t.text('device')
    t.text('country')
    t.text('language')
    t.text('screen')
    t.jsonb('data')
    t.index(['site_id', 'ts'], 'web_event_site_ts_idx')
    t.index(['site_id', 'visitor_id', 'ts'], 'web_event_site_visitor_ts_idx')
  })
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('web_event').dropTableIfExists('site')
}
