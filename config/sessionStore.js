const path = require("path");
const { Pool } = require("pg");
const SQLiteStore = require("connect-sqlite3");
const PgSessionStore = require("connect-pg-simple");

const SESSION_SCHEMA = "tlmps_private";
const SESSION_TABLE = "sessions";

function isPostgresConfigured() {
  return (
    process.env.DB_DRIVER === "postgres" ||
    (!process.env.DB_DRIVER && Boolean(process.env.DATABASE_URL))
  );
}

async function preparePostgresSessionTable(pool) {
  await pool.query(`CREATE SCHEMA IF NOT EXISTS "${SESSION_SCHEMA}"`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS "${SESSION_SCHEMA}"."${SESSION_TABLE}" (
      sid varchar NOT NULL PRIMARY KEY,
      sess json NOT NULL,
      expire timestamp(6) NOT NULL
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS "idx_tlmps_sessions_expire"
    ON "${SESSION_SCHEMA}"."${SESSION_TABLE}" (expire)
  `);
  await pool.query(`
    ALTER TABLE "${SESSION_SCHEMA}"."${SESSION_TABLE}"
    ENABLE ROW LEVEL SECURITY
  `);
  await pool.query(`REVOKE ALL ON SCHEMA "${SESSION_SCHEMA}" FROM PUBLIC`);
  await pool.query(
    `REVOKE ALL ON TABLE "${SESSION_SCHEMA}"."${SESSION_TABLE}" FROM PUBLIC`,
  );
  await pool.query(`
    DO $$
    DECLARE role_name text;
    BEGIN
      FOR role_name IN
        SELECT rolname FROM pg_roles
        WHERE rolname IN ('anon', 'authenticated', 'service_role')
      LOOP
        EXECUTE format('REVOKE ALL ON SCHEMA "${SESSION_SCHEMA}" FROM %I', role_name);
        EXECUTE format('REVOKE ALL ON TABLE "${SESSION_SCHEMA}"."${SESSION_TABLE}" FROM %I', role_name);
        EXECUTE format(
          'ALTER DEFAULT PRIVILEGES IN SCHEMA "${SESSION_SCHEMA}" REVOKE ALL ON TABLES FROM %I',
          role_name
        );
      END LOOP;
    END
    $$
  `);
}

function createSessionStore(session, sessionDirectory) {
  if (!isPostgresConfigured()) {
    const SqliteStore = SQLiteStore(session);
    return {
      store: new SqliteStore({
        db: "sessions.sqlite",
        dir: path.resolve(sessionDirectory),
        concurrentDb: true,
      }),
      ready: Promise.resolve(),
      close: () => Promise.resolve(),
    };
  }

  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required for PostgreSQL session storage.");
  }

  const sessionPoolMax = Math.min(
    Math.max(Math.floor(Number(process.env.SESSION_PG_POOL_MAX) || 2), 1),
    5,
  );
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: sessionPoolMax,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
  });
  pool.on("error", (error) => {
    console.error(
      "PostgreSQL session store connection error:",
      error.code || error.message,
    );
  });

  const PostgresStore = PgSessionStore(session);
  const store = new PostgresStore({
    pool,
    schemaName: SESSION_SCHEMA,
    tableName: SESSION_TABLE,
    createTableIfMissing: false,
    pruneSessionInterval: 15 * 60,
  });

  const ready = preparePostgresSessionTable(pool).catch(async (error) => {
    await pool.end();
    throw error;
  });

  return {
    store,
    ready,
    close: () => pool.end(),
  };
}

module.exports = {
  createSessionStore,
  preparePostgresSessionTable,
};
