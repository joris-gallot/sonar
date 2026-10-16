import { db } from '../db/index.ts'
import { createPostgresLogStore } from './store.ts'

export const logStore = createPostgresLogStore(db)
