export default function HomePage() {
  return (
    <main style={{ maxWidth: '42rem', margin: '3rem auto', padding: '0 1rem', fontFamily: 'system-ui, sans-serif', lineHeight: 1.5 }}>
      <h1>Project Catalina: 01A Local Baseline</h1>
      <p>
        Synthetic local-only verification runtime. Organization isolation, duplicate-write protection,
        and database recovery are verified through the automated 01A suite against PostgreSQL 18.7.
      </p>
      <p>
        Runtime check: <a href="/api/health">/api/health</a>
      </p>
    </main>
  )
}
