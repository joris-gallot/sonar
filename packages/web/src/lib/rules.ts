import type { AlertRule, AlertRuleInput } from '@/composables/useAlerts'
import { LEVELS } from '@/lib/levels'

/** One-sentence description of what a rule watches, as shown in the rules list. */
export function describeRule(rule: AlertRule | AlertRuleInput): string {
  const { filters } = rule
  if (rule.kind === 'metric')
    return describeMetricRule(rule)
  if (rule.kind === 'silence')
    return `No logs from ${describeLogSource(filters)} for ${rule.windowMinutes} min`

  const parts = [`${rule.threshold}+ logs in ${rule.windowMinutes} min`]
  const level = LEVELS.find(l => l.value === filters.minLevel)
  if (level)
    parts.push(`${level.name} and above`)
  parts.push(filters.services?.length ? `from ${filters.services.join(', ')}` : 'from any service')
  if (filters.hosts?.length)
    parts.push(`on ${filters.hosts.join(', ')}`)
  if (filters.search)
    parts.push(`matching “${filters.search}”`)
  return parts.join(', ')
}

// Mirrors describeLogFilters on the server, which words the Telegram messages.
function describeLogSource(filters: AlertRuleInput['filters']): string {
  const services = filters.services?.length ? filters.services.join(', ') : undefined
  const hosts = filters.hosts?.length ? filters.hosts.join(', ') : undefined
  const parts = [services && hosts ? `${services} on ${hosts}` : services ?? (hosts ? `host ${hosts}` : 'any service')]
  const level = LEVELS.find(l => l.value === filters.minLevel)
  if (level)
    parts.push(`${level.name} and above`)
  if (filters.search)
    parts.push(`matching “${filters.search}”`)
  return parts.join(', ')
}

const METRIC_LABELS = { cpu: 'CPU', memory: 'Memory', disk: 'Disk' } as const

function describeMetricRule(rule: AlertRule | AlertRuleInput): string {
  const where = rule.filters.hosts?.length ? rule.filters.hosts.join(', ') : 'any server'
  if (rule.metric === 'silent' || !rule.metric)
    return `No metrics from ${where} for ${rule.windowMinutes} min`
  const verb = rule.metric === 'cpu' ? 'averages' : 'stays'
  return `${METRIC_LABELS[rule.metric]} ${verb} above ${rule.threshold}% for ${rule.windowMinutes} min on ${where}`
}

/** A server alert's starting point when the dialog switches to it. */
export function metricRuleDefaults(): Pick<AlertRuleInput, 'metric' | 'filters' | 'threshold' | 'windowMinutes' | 'cooldownMinutes'> {
  return { metric: 'disk', filters: {}, threshold: 85, windowMinutes: 10, cooldownMinutes: 60 }
}

export function emptyRule(): AlertRuleInput {
  return {
    name: '',
    enabled: true,
    kind: 'threshold',
    metric: null,
    filters: { minLevel: 50 },
    threshold: 1,
    windowMinutes: 5,
    cooldownMinutes: 30,
  }
}
