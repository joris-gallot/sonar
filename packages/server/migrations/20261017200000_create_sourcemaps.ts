import type { Knex } from 'knex'

// Source maps uploaded by sentry-cli (through the bundler plugins), matching src/db/schemas/errors.ts.
export async function up(knex: Knex): Promise<void> {
  // Chunks of an artifact bundle between their upload and the bundle's assembly.
  await knex.schema.createTable('upload_chunk', (t) => {
    t.text('checksum').primary()
    t.binary('data').notNullable()
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
  })

  await knex.schema.createTable('source_map', (t) => {
    t.bigIncrements('id')
    // The id the bundler injected into the script and its map; events carry it in debug_meta.
    t.text('debug_id').unique()
    t.text('release')
    // The script's URL as sentry-cli records it, like ~/assets/index-B5xweun_.js.
    t.text('url').notNullable()
    t.text('content').notNullable()
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    // A release can stay in production long after its upload: retention goes by last use.
    t.timestamp('last_used_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    t.index(['release', 'url'], 'source_map_release_url_idx')
  })
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('source_map').dropTableIfExists('upload_chunk')
}
