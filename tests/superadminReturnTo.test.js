const assert = require("node:assert/strict");
const { getSafeSuperadminReturnTo } = require("../services/superadminReturnTo");

assert.equal(
  getSafeSuperadminReturnTo("/superadmin/all-students?class=SSS1"),
  "/superadmin/all-students?class=SSS1",
);
assert.equal(getSafeSuperadminReturnTo("/superadmin"), "/superadmin");
assert.equal(getSafeSuperadminReturnTo("/superadmin/login"), null);
assert.equal(getSafeSuperadminReturnTo("/superadmin/logout"), null);
assert.equal(getSafeSuperadminReturnTo("/student/profile"), null);
assert.equal(getSafeSuperadminReturnTo("//attacker.example/superadmin"), null);
assert.equal(
  getSafeSuperadminReturnTo("https://attacker.example/superadmin"),
  null,
);
assert.equal(getSafeSuperadminReturnTo("/superadmin\\@attacker.example"), null);
assert.equal(getSafeSuperadminReturnTo("/superadmin/%2e%2e/login"), null);

console.log("Superadmin return destination tests passed.");
