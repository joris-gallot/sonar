import type { Knex } from 'knex'

export async function up(knex: Knex): Promise<void> {
  await knex.raw('CREATE EXTENSION IF NOT EXISTS pg_trgm')

  // The primary key must include the partition key. Daily partitions are created at runtime
  // by LogStore.ensurePartitions; there is no default partition, so dropping a day stays a
  // metadata-only operation and out-of-range rows are rejected instead of piling up.
  await knex.raw(`
    CREATE TABLE logs (
      id bigint GENERATED ALWAYS AS IDENTITY,
      ts timestamptz NOT NULL,
      received_at timestamptz NOT NULL DEFAULT now(),
      host text NOT NULL,
      service text NOT NULL,
      level smallint NOT NULL,
      msg text NOT NULL,
      request_id text,
      attrs jsonb NOT NULL DEFAULT '{}',
      PRIMARY KEY (ts, id)
    ) PARTITION BY RANGE (ts)
  `)

  await knex.raw('CREATE INDEX logs_service_ts_idx ON logs (service, ts)')
  await knex.raw('CREATE INDEX logs_level_ts_idx ON logs (level, ts)')
  await knex.raw('CREATE INDEX logs_request_id_idx ON logs (request_id) WHERE request_id IS NOT NULL')
  await knex.raw('CREATE INDEX logs_msg_trgm_idx ON logs USING gin (msg gin_trgm_ops)')
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP TABLE IF EXISTS logs')
}
