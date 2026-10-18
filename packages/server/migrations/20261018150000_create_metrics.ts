import type { Knex } from 'knex'

// Server and container metrics, matching src/db/schemas/metrics.ts.
export async function up(knex: Knex): Promise<void> {
  // One row per host and Vector scrape (raw, 30 s), compacted into 5-minute averages after two days.
  await knex.schema.createTable('host_metric', (t) => {
    t.text('host').notNullable()
    t.timestamp('ts', { useTz: true }).notNullable()
    // How many seconds the row covers: the scrape interval, or 300 once compacted.
    t.integer('bucket_seconds').notNullable()
    // Busy share of all cores, 0 to 1. Rates are null on the first scrape after a restart.
    t.double('cpu')
    t.integer('cores')
    t.double('memory_used')
    t.double('memory_total')
    t.double('swap_used')
    t.double('swap_total')
    t.double('load1')
    t.double('load5')
    t.double('load15')
    // The root filesystem.
    t.double('disk_used')
    t.double('disk_total')
    // Bytes per second.
    t.double('disk_read')
    t.double('disk_write')
    t.double('net_rx')
    t.double('net_tx')
    t.primary(['host', 'ts'])
  })

  await knex.schema.createTable('container_metric', (t) => {
    t.text('host').notNullable()
    t.text('container_id').notNullable()
    t.timestamp('ts', { useTz: true }).notNullable()
    t.integer('bucket_seconds').notNullable()
    // Share of the host's cores, like the host's cpu: 0.5 is half the machine.
    t.double('cpu')
    t.double('memory')
    t.primary(['host', 'container_id', 'ts'])
    t.index(['host', 'ts'], 'container_metric_host_ts_idx')
  })

  // Container ids seen in the logs with their names: metrics only know containers by id.
  await knex.schema.createTable('docker_container', (t) => {
    t.text('host').notNullable()
    t.text('container_id').notNullable()
    t.text('name').notNullable()
    t.text('service').notNullable()
    t.timestamp('last_seen_at', { useTz: true }).notNullable()
    t.primary(['host', 'container_id'])
  })
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('docker_container').dropTableIfExists('container_metric').dropTableIfExists('host_metric')
}
