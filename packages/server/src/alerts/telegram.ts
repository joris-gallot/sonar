export interface TelegramChannel {
  botToken: string
  chatId: string
}

export type SendResult = { ok: true } | { ok: false, error: string }

const API_URL = 'https://api.telegram.org'
const TIMEOUT_MS = 10_000

export function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

/** Sends an HTML-formatted message. Never throws: failures come back as `{ ok: false }` with Telegram's reason. */
export async function sendTelegramMessage(channel: TelegramChannel, html: string, fetchImpl: typeof fetch = fetch): Promise<SendResult> {
  try {
    const res = await fetchImpl(`${API_URL}/bot${channel.botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: channel.chatId, text: html, parse_mode: 'HTML', link_preview_options: { is_disabled: true } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (res.ok)
      return { ok: true }
    const body = await res.json().catch(() => undefined) as { description?: string } | undefined
    return { ok: false, error: body?.description ?? `Telegram answered HTTP ${res.status}` }
  }
  catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
