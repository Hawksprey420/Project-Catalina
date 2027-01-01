import { seed01F } from '../src/lib/seed-01f'

async function main() {
  const t0 = performance.now()
  await seed01F()
  console.log(JSON.stringify({ cmd: 'seed-01f', elapsedMs: Number((performance.now() - t0).toFixed(2)) }))
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
