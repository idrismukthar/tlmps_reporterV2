const assert = require("node:assert/strict");
const teacherRoutes = require("../routes/teacher");

const preview = teacherRoutes.buildScorePreview(
  [
    {
      Admission_no: "26001",
      "CA (40 MARKS)": 32,
      "MCQ (30 MARKS)": 20,
      "THEORY (30 MARKS)": 25,
    },
    {
      Admission_no: "",
      "CA (40 MARKS)": "",
      "MCQ (30 MARKS)": "",
      "THEORY (30 MARKS)": "",
    },
  ],
  new Set(["26001"]),
);
assert.deepEqual(preview.errors, []);
assert.deepEqual(preview.scores, {
  "26001": { ca_score: 32, mcq_score: 20, theory_score: 25 },
});

const invalidPreview = teacherRoutes.buildScorePreview(
  [
    {
      Admission_no: "26001",
      "CA (40 MARKS)": 41,
      "MCQ (30 MARKS)": 20,
      "THEORY (30 MARKS)": 25,
    },
    {
      Admission_no: "99999",
      "CA (40 MARKS)": 20,
      "MCQ (30 MARKS)": 20,
      "THEORY (30 MARKS)": 20,
    },
    {
      Admission_no: "26002",
      "CA (40 MARKS)": 20,
      "MCQ (30 MARKS)": 20,
      "THEORY (30 MARKS)": 20,
    },
    {
      Admission_no: "26002",
      "CA (40 MARKS)": 20,
      "MCQ (30 MARKS)": 20,
      "THEORY (30 MARKS)": 20,
    },
  ],
  new Set(["26001", "26002"]),
);
assert.equal(invalidPreview.errors.length, 3);
assert.match(invalidPreview.errors[0], /invalid score/);
assert.match(invalidPreview.errors[1], /not enrolled/);
assert.match(invalidPreview.errors[2], /appears more than once/);
console.log("teacher score preview tests passed");
