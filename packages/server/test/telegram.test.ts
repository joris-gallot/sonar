import { describe, expect, it } from 'vitest'
import { sendTelegramMessage } from '../src/alerts/telegram.ts'

const channel = { botToken: '123:abc', chatId: '42' }

describe('sendTelegramMessage', () => {
  it('posts an HTML message to the bot API', async () => {
    let request: { url: string, body: unknown } | undefined
    const fetchImpl = (async (url: string, init: RequestInit) => {
      request = { url, body: JSON.parse(String(init.body)) }
      return new Response('{"ok":true}')
    }) as typeof fetch

    expect(await sendTelegramMessage(channel, '<b>hi</b>', fetchImpl)).toEqual({ ok: true })
    expect(request).toMatchObject({ url: 'https://api.telegram.org/bot123:abc/sendMessage', body: { chat_id: '42', text: '<b>hi</b>', parse_mode: 'HTML' } })
  })

  it('returns Telegram’s reason instead of throwing', async () => {
    const refused = (async () => new Response('{"ok":false,"description":"Bad Request: chat not found"}', { status: 400 })) as typeof fetch
    expect(await sendTelegramMessage(channel, 'x', refused)).toEqual({ ok: false, error: 'Bad Request: chat not found' })

    const offline = (async () => {
      throw new Error('getaddrinfo ENOTFOUND')
    }) as typeof fetch
    expect(await sendTelegramMessage(channel, 'x', offline)).toEqual({ ok: false, error: 'getaddrinfo ENOTFOUND' })
  })
})
