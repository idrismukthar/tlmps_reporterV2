const assert = require("assert");
const {
  decryptNin,
  encryptNin,
  normalizePhone,
  validStrongPassword,
} = require("../services/staffPrivacy");

const nin = "12345678901";
const encrypted = encryptNin(nin);
assert.notStrictEqual(encrypted, nin);
assert.strictEqual(decryptNin(encrypted), nin);
assert.strictEqual(encryptNin(""), null);
assert.strictEqual(normalizePhone("+234 801-234-5678"), "+2348012345678");
assert.strictEqual(validStrongPassword("StrongPass1"), true);
assert.strictEqual(validStrongPassword("lettersOnly"), false);
assert.strictEqual(validStrongPassword("short1"), false);
console.log("staff privacy tests passed");
