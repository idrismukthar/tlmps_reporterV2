const crypto = require("crypto");

const encryptionKey = crypto
  .createHash("sha256")
  .update(
    process.env.LOCAL_IDENTIFIER_ENCRYPTION_KEY ||
      process.env.IDENTIFIER_ENCRYPTION_KEY ||
      process.env.SESSION_SECRET ||
      "tlmps_local_staff_identifier_key",
  )
  .digest();

const encryptNin = (value) => {
  if (!value) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey, iv);
  const encrypted = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  return `v1:${iv.toString("hex")}:${cipher
    .getAuthTag()
    .toString("hex")}:${encrypted.toString("hex")}`;
};

const decryptNin = (value) => {
  if (!value || !value.startsWith("v1:")) return "";
  const [, ivHex, tagHex, encryptedHex] = value.split(":");
  try {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      encryptionKey,
      Buffer.from(ivHex, "hex"),
    );
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    return Buffer.concat([
      decipher.update(Buffer.from(encryptedHex, "hex")),
      decipher.final(),
    ]).toString("utf8");
  } catch (error) {
    console.error("Could not decrypt a local staff NIN.");
    return "";
  }
};

const normalizePhone = (value) => String(value || "").replace(/[^\d+]/g, "");
const validStrongPassword = (value) =>
  typeof value === "string" &&
  value.length >= 8 &&
  /[A-Za-z]/.test(value) &&
  /\d/.test(value);

module.exports = {
  decryptNin,
  encryptNin,
  normalizePhone,
  validStrongPassword,
};
