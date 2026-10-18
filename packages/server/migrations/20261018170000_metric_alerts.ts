import type { Knex } from 'knex'

// Alert rules on server metrics: kind `metric`, with the measure watched in `metric` and the percentage in `threshold`.
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`
    ALTER TABLE alert_rule DROP CONSTRAINT alert_rule_kind_check;
    ALTER TABLE alert_rule ADD CONSTRAINT alert_rule_kind_check CHECK (kind IN ('threshold', 'silence', 'metric'));
    ALTER TABLE alert_rule ADD COLUMN metric text CHECK (metric IN ('cpu', 'memory', 'disk', 'silent'));
    ALTER TABLE alert_event DROP CONSTRAINT alert_event_kind_check;
    ALTER TABLE alert_event ADD CONSTRAINT alert_event_kind_check CHECK (kind IN ('threshold', 'silence', 'recovery', 'metric'));
  `)
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`
    DELETE FROM alert_event WHERE kind = 'metric';
    DELETE FROM alert_rule WHERE kind = 'metric';
    ALTER TABLE alert_event DROP CONSTRAINT alert_event_kind_check;
    ALTER TABLE alert_event ADD CONSTRAINT alert_event_kind_check CHECK (kind IN ('threshold', 'silence', 'recovery'));
    ALTER TABLE alert_rule DROP COLUMN metric;
    ALTER TABLE alert_rule DROP CONSTRAINT alert_rule_kind_check;
    ALTER TABLE alert_rule ADD CONSTRAINT alert_rule_kind_check CHECK (kind IN ('threshold', 'silence'));
  `)
}
