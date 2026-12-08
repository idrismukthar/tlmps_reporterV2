const assert = require("node:assert/strict");
const { buildAttendanceSummaries } = require("../services/studentAttendanceDetails");

const summaries = buildAttendanceSummaries([
  {
    term_id: 1,
    term_name: "First Term",
    term_number: 1,
    session_name: "2025/2026",
    attendance_date: "2025-09-03",
    status: "P",
  },
  {
    term_id: 1,
    term_name: "First Term",
    term_number: 1,
    session_name: "2025/2026",
    attendance_date: "2025-09-01",
    status: "P",
  },
  {
    term_id: 1,
    term_name: "First Term",
    term_number: 1,
    session_name: "2025/2026",
    attendance_date: "2025-09-02",
    status: "A",
  },
  {
    term_id: 2,
    term_name: "First Term",
    term_number: 1,
    session_name: "2026/2027",
    attendance_date: null,
    status: null,
  },
]);

assert.deepEqual(summaries[0], {
  term_id: 1,
  term_name: "First Term",
  term_number: 1,
  session_name: "2025/2026",
  days_present: 2,
  days_absent: 1,
  days_recorded: 3,
  attendance_rate: 67,
  max_streak: 1,
  attendance_records: [
    { date: "2025-09-01", status: "P" },
    { date: "2025-09-02", status: "A" },
    { date: "2025-09-03", status: "P" },
  ],
});
assert.equal(summaries[1].attendance_rate, null);
assert.deepEqual(summaries[1].attendance_records, []);
assert.deepEqual(buildAttendanceSummaries([]), []);

console.log("Student attendance detail tests passed.");
