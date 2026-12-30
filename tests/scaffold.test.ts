import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()

describe('01A scaffold and documentation hygiene', () => {
  it('compose.yaml binds strictly to 127.0.0.1 and defines a healthcheck', () => {
    const compose = fs.readFileSync(path.join(ROOT, 'compose.yaml'), 'utf8')
    expect(compose).toContain('127.0.0.1:15432:5432')
    expect(compose).not.toMatch(/["']0\.0\.0\.0:/)
    expect(compose).toContain('healthcheck:')
    expect(compose).toContain('postgres:18.7')
  })

  it('.env.example contains no secrets or service_role keys', () => {
    const envExample = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8')
    expect(envExample.toLowerCase()).not.toContain('service_role')
    expect(envExample).toMatch(/^PGPASSWORD_ADMIN=$/m)
    expect(envExample).toMatch(/^PGPASSWORD_MIGRATOR=$/m)
    expect(envExample).toMatch(/^PGPASSWORD_RUNTIME=$/m)
    expect(envExample).toMatch(/^BETTER_AUTH_SECRET=$/m)
  })

  it('plans/ and docs/ contain no stray control characters outside fenced code blocks', () => {
    const scanDir = (dir: string, out: string[]) => {
      if (!fs.existsSync(dir)) return
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) scanDir(full, out)
        else if (entry.name.endsWith('.md')) out.push(full)
      }
    }
    const files: string[] = []
    scanDir(path.join(ROOT, 'plans'), files)
    scanDir(path.join(ROOT, 'docs'), files)

    const bad: string[] = []
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8')
      const lines = text.replaceAll('\r\n', '\n').split('\n')
      let inFence = false
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        if (line.trimStart().startsWith('```') || line.trimStart().startsWith('~~~')) {
          inFence = !inFence
          continue
        }
        if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\r]/.test(line)) {
          bad.push(`${path.relative(ROOT, file)}:${i + 1} control-char`)
        }
        if (!inFence && line.includes('\t')) {
          bad.push(`${path.relative(ROOT, file)}:${i + 1} tab-outside-fence`)
        }
      }
    }
    expect(bad).toEqual([])
  })
})
