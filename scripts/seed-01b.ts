import { seed01B } from '../src/lib/seed-01b'

seed01B()
  .then(() => {
    console.log(JSON.stringify({ cmd: 'seed:01b', ok: true }))
    process.exit(0)
  })
  .catch((err) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  })
