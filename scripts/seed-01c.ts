import { seed01C } from '../src/lib/seed-01c'

async function main() {
  const t0 = performance.now()
  await seed01C()
  console.log(JSON.stringify({ cmd: 'seed-01c', elapsedMs: Number((performance.now() - t0).toFixed(2)) }))
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
