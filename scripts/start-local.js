const path = require("path");
const crypto = require("crypto");
const fs = require("fs");

const localDataDirectory = path.resolve(__dirname, "../data");
fs.mkdirSync(localDataDirectory, { recursive: true });

const localKeyPath = path.join(localDataDirectory, "local-staff-encryption.key");
if (!process.env.LOCAL_IDENTIFIER_ENCRYPTION_KEY && !fs.existsSync(localKeyPath)) {
  try {
    fs.writeFileSync(localKeyPath, crypto.randomBytes(32).toString("hex"), {
      flag: "wx",
      mode: 0o600,
    });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
}

process.env.DB_DRIVER = "sqlite";
process.env.DB_SKIP_COPY = "true";
process.env.DB_PATH =
  process.env.LOCAL_DB_PATH ||
  path.join(localDataDirectory, "local-development.sqlite");
process.env.SESSION_DIR =
  process.env.LOCAL_SESSION_DIR || path.join(localDataDirectory, "local-sessions");
process.env.UPLOAD_DIR =
  process.env.LOCAL_UPLOAD_DIR || path.join(localDataDirectory, "local-uploads");
process.env.STAFF_UPLOAD_DIR =
  process.env.LOCAL_STAFF_UPLOAD_DIR ||
  path.join(localDataDirectory, "local-staff-uploads");
process.env.SESSION_SECRET =
  process.env.LOCAL_SESSION_SECRET || "local-only-development-session-secret";
process.env.LOCAL_ONLY = "true";
process.env.LOCAL_IDENTIFIER_ENCRYPTION_KEY =
  process.env.LOCAL_IDENTIFIER_ENCRYPTION_KEY ||
  fs.readFileSync(localKeyPath, "utf8").trim();
process.env.PORT = process.env.LOCAL_PORT || process.env.PORT || "3000";

console.log(`Local-only mode: SQLite database at ${process.env.DB_PATH}`);
require("../app");
