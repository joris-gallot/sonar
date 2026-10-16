import { defineConfig } from 'vitest/config'

// Integration tests run against the docker-compose Postgres in a dedicated `sonar_test` DB,
// recreated and migrated by globalSetup. The dev DB is never touched.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    globalSetup: ['./test/global-setup.ts'],
    setupFiles: ['./test/setup-env.ts'],
    // One shared DB truncated per test: keep files serial.
    fileParallelism: false,
  },
})
