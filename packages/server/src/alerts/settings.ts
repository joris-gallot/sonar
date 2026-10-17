import type { TelegramChannel } from './telegram.ts'
import { eq } from 'drizzle-orm'
import { db } from '../db/index.ts'
import { setting } from '../db/schemas/index.ts'

const TELEGRAM_KEY = 'telegram'

export async function getTelegramChannel(): Promise<TelegramChannel | undefined> {
  const [row] = await db.select().from(setting).where(eq(setting.key, TELEGRAM_KEY))
  return row?.value as TelegramChannel | undefined
}

export async function saveTelegramChannel(channel: TelegramChannel): Promise<void> {
  await db.insert(setting).values({ key: TELEGRAM_KEY, value: channel }).onConflictDoUpdate({ target: setting.key, set: { value: channel, updatedAt: new Date() } })
}

export async function deleteTelegramChannel(): Promise<void> {
  await db.delete(setting).where(eq(setting.key, TELEGRAM_KEY))
}

/** What the UI may see: the bot token never leaves the server, only its last characters. */
export function describeTelegramChannel(channel: TelegramChannel | undefined) {
  return channel
    ? { configured: true as const, chatId: channel.chatId, botTokenHint: `…${channel.botToken.slice(-4)}` }
    : { configured: false as const }
}
