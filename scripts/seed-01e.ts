import { seed01E } from '../src/lib/seed-01e'

async function main() {
  const t0 = performance.now()
  await seed01E()
  console.log(JSON.stringify({ cmd: 'seed-01e', elapsedMs: Number((performance.now() - t0).toFixed(2)) }))
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
