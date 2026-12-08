const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const pg = require("pg");

class FakePool {
  constructor(options) {
    this.options = options;
    this.sessions = new Map();
    this.statements = [];
    FakePool.instances.push(this);
  }

  on() {}

  async query(sql, params = []) {
    this.statements.push(sql);
    if (sql.startsWith("INSERT INTO")) {
      this.sessions.set(params[2], params[0]);
      return { rows: [{ sid: params[2] }] };
    }
    if (sql.startsWith("SELECT sess FROM")) {
      const session = this.sessions.get(params[0]);
      return { rows: session ? [{ sess: session }] : [] };
    }
    if (sql.startsWith("DELETE FROM")) {
      this.sessions.delete(params[0]);
      return { rows: [] };
    }
    return { rows: [] };
  }

  async end() {}
}
FakePool.instances = [];

const originalPool = pg.Pool;
pg.Pool = FakePool;
delete require.cache[require.resolve("../config/sessionStore")];
const { createSessionStore } = require("../config/sessionStore");
const session = require("express-session");

const originalEnvironment = {
  DB_DRIVER: process.env.DB_DRIVER,
  DATABASE_URL: process.env.DATABASE_URL,
  SESSION_PG_POOL_MAX: process.env.SESSION_PG_POOL_MAX,
};

function restoreEnvironmentValue(name, value) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

const storeSet = (store, id, value) =>
  new Promise((resolve, reject) =>
    store.set(id, value, (error) => (error ? reject(error) : resolve())),
  );
const storeGet = (store, id) =>
  new Promise((resolve, reject) =>
    store.get(id, (error, value) => (error ? reject(error) : resolve(value))),
  );

async function main() {
  let sessionStore;
  let localSessionStore;
  let localSessionDirectory;
  try {
    process.env.DB_DRIVER = "postgres";
    process.env.DATABASE_URL = "postgres://test:secret@localhost/test";
    process.env.SESSION_PG_POOL_MAX = "2";

    sessionStore = createSessionStore(session, ".");
    await sessionStore.ready;

    assert.equal(sessionStore.store.constructor.name, "PGStore");
    const fakePool = FakePool.instances[0];
    assert.ok(fakePool);
    assert.equal(fakePool.options.max, 2);
    assert.ok(
      fakePool.statements.some((sql) =>
        sql.includes("ENABLE ROW LEVEL SECURITY"),
      ),
    );
    assert.ok(
      fakePool.statements.some((sql) =>
        sql.includes("REVOKE ALL ON TABLE"),
      ),
    );

    const now = new Date(Date.now() + 60_000);
    await Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        storeSet(sessionStore.store, `session-${index}`, {
          cookie: { expires: now },
          ...(index === 0
            ? { isSuperAdmin: true }
            : { student: { admission_no: `student-${index}` } }),
        }),
      ),
    );

    const sessions = await Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        storeGet(sessionStore.store, `session-${index}`),
      ),
    );
    assert.equal(sessions.length, 50);
    assert.equal(sessions[0].isSuperAdmin, true);
    assert.equal(sessions[1].student.admission_no, "student-1");
    assert.equal(sessions[49].student.admission_no, "student-49");

    process.env.DB_DRIVER = "sqlite";
    localSessionDirectory = fs.mkdtempSync(
      path.join(os.tmpdir(), "tlmps-session-store-"),
    );
    localSessionStore = createSessionStore(session, localSessionDirectory);
    await storeSet(localSessionStore.store, "local-session", {
      cookie: { expires: now },
      student: { admission_no: "local-student" },
    });
    assert.equal(
      (await storeGet(localSessionStore.store, "local-session")).student
        .admission_no,
      "local-student",
    );
  } finally {
    if (sessionStore) await sessionStore.close();
    if (localSessionStore) {
      await new Promise((resolve, reject) =>
        localSessionStore.store.db.close((error) =>
          error ? reject(error) : resolve(),
        ),
      );
    }
    if (localSessionDirectory) {
      fs.rmSync(localSessionDirectory, { recursive: true, force: true });
    }
    for (const [name, value] of Object.entries(originalEnvironment)) {
      restoreEnvironmentValue(name, value);
    }
    pg.Pool = originalPool;
  }
}

main()
  .then(() => console.log("PostgreSQL session store concurrency tests passed."))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
