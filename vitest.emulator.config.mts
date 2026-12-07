import { defineConfig } from 'vitest/config'
import path from 'node:path'

export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname) } },
  // 30s: the cold emulator plus 10 contending transactions can exceed Vitest's 5s default.
  test: { include: ['**/*.emulator.test.ts'], exclude: ['node_modules/**'], testTimeout: 30000 },
})
