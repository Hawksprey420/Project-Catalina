import { seed01D } from '../src/lib/seed-01d'

async function main() {
  const t0 = performance.now()
  await seed01D()
  console.log(JSON.stringify({ cmd: 'seed-01d', elapsedMs: Number((performance.now() - t0).toFixed(2)) }))
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
