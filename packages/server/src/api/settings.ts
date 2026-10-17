import { Hono } from 'hono'
import { z } from 'zod'
import { deleteTelegramChannel, describeTelegramChannel, getTelegramChannel, saveTelegramChannel } from '../alerts/settings.ts'
import { escapeHtml, sendTelegramMessage } from '../alerts/telegram.ts'
import { validJson } from './validate.ts'

// botToken omitted = keep the stored one (the UI never receives it, so it can't send it back).
const telegramSchema = z.object({
  botToken: z.string().trim().regex(/^\d+:[\w-]+$/, 'This doesn’t look like a bot token from BotFather (123456:ABC…)').optional(),
  chatId: z.string().trim().regex(/^-?\d+$|^@\w+$/, 'Use the numeric chat id (or @channelname)'),
})

export const settingsApi = new Hono()
  .get('/telegram', async c => c.json(describeTelegramChannel(await getTelegramChannel()), 200))
  .put('/telegram', validJson(telegramSchema), async (c) => {
    const { botToken, chatId } = c.req.valid('json')
    const token = botToken ?? (await getTelegramChannel())?.botToken
    if (!token)
      return c.json({ error: 'Enter the bot token.' }, 400)
    await saveTelegramChannel({ botToken: token, chatId })
    return c.json(describeTelegramChannel({ botToken: token, chatId }), 200)
  })
  .delete('/telegram', async (c) => {
    await deleteTelegramChannel()
    return c.json(describeTelegramChannel(undefined), 200)
  })
  .post('/telegram/test', async (c) => {
    const channel = await getTelegramChannel()
    if (!channel)
      return c.json({ error: 'Save the bot token and chat id first.' }, 400)
    const result = await sendTelegramMessage(channel, `✅ <b>sonar</b> can reach this chat.\n${escapeHtml(new Date().toUTCString())}`)
    return result.ok ? c.json({ ok: true }, 200) : c.json({ error: `Telegram refused the message: ${result.error}` }, 502)
  })
