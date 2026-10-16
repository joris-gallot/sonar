import type { Knex } from 'knex'

// Better Auth core tables (email + password only), matching src/db/schemas/auth.ts.
export async function up(knex: Knex): Promise<void> {
  await knex.schema
    .createTable('user', (t) => {
      t.text('id').primary()
      t.text('name').notNullable()
      t.text('email').notNullable().unique()
      t.boolean('email_verified').notNullable().defaultTo(false)
      t.text('image')
      t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
      t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
    })
    .createTable('session', (t) => {
      t.text('id').primary()
      t.timestamp('expires_at', { useTz: true }).notNullable()
      t.text('token').notNullable().unique()
      t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
      t.timestamp('updated_at', { useTz: true }).notNullable()
      t.text('ip_address')
      t.text('user_agent')
      t.text('user_id').notNullable().references('id').inTable('user').onDelete('CASCADE')
      t.index(['user_id'], 'session_user_id_idx')
    })
    .createTable('account', (t) => {
      t.text('id').primary()
      t.text('account_id').notNullable()
      t.text('provider_id').notNullable()
      t.text('user_id').notNullable().references('id').inTable('user').onDelete('CASCADE')
      t.text('access_token')
      t.text('refresh_token')
      t.text('id_token')
      t.timestamp('access_token_expires_at', { useTz: true })
      t.timestamp('refresh_token_expires_at', { useTz: true })
      t.text('scope')
      t.text('password')
      t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
      t.timestamp('updated_at', { useTz: true }).notNullable()
      t.index(['user_id'], 'account_user_id_idx')
    })
    .createTable('verification', (t) => {
      t.text('id').primary()
      t.text('identifier').notNullable()
      t.text('value').notNullable()
      t.timestamp('expires_at', { useTz: true }).notNullable()
      t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
      t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
      t.index(['identifier'], 'verification_identifier_idx')
    })
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema
    .dropTableIfExists('verification')
    .dropTableIfExists('account')
    .dropTableIfExists('session')
    .dropTableIfExists('user')
}
