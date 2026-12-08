const assert = require("node:assert/strict");
const ejs = require("ejs");
const path = require("path");

async function main() {
  const html = await ejs.renderFile(
    path.join(__dirname, "../views/student/profile.ejs"),
    {
      student: {
        admission_no: "26001",
        surname: "Student",
        middle_name: "",
        last_name: "Example",
        class_name: "JSS1",
        gender: "Female",
        dob: "",
        state_of_origin: "",
        lga: "",
        department: "",
        club: "",
        society: "",
        passport_url: null,
        phone_number: "PHONE-PRIVATE-123",
        email: "EMAIL-PRIVATE@example.com",
        address: "ADDRESS-PRIVATE-456",
      },
      sessionSummaries: [],
      sessions: [],
      attendanceSummaries: [],
    },
  );

  for (const privateValue of [
    "PHONE-PRIVATE-123",
    "EMAIL-PRIVATE@example.com",
    "ADDRESS-PRIVATE-456",
  ]) {
    assert.equal(html.includes(privateValue), false);
  }
  assert.equal((html.match(/data-contact-field=/g) || []).length, 3);

  console.log("Profile privacy tests passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
