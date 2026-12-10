const assert = require("node:assert/strict");
const ejs = require("ejs");
const XLSX = require("xlsx");
const JSZip = require("jszip");
const {
  buildAttendanceAnalytics,
  createAttendanceWorkbook,
} = require("../services/attendanceWorkbook");

const term = {
  session_name: "2026/2027",
  term_name: "First Term",
  term_id: 13,
  resumption_date: "2026-09-01",
  vacation_date: "2026-09-03",
};
const students = [
  {
    admission_no: "A001",
    surname: "Alpha",
    middle_name: "",
    last_name: "Student",
    gender: "M",
  },
  {
    admission_no: "A002",
    surname: "Beta",
    middle_name: "",
    last_name: "Student",
    gender: "F",
  },
];
const dates = ["2026-09-01", "2026-09-02", "2026-09-03"];
const dayMap = {
  "2026-09-02": { is_holiday: 1, holiday_name: "Founders Day" },
};
const recordMap = {
  "2026-09-01:A001": "P",
  "2026-09-03:A001": "A",
  "2026-09-01:A002": "P",
};

const analytics = buildAttendanceAnalytics({ students, dates, dayMap, recordMap });
assert.equal(analytics.expectedDates.length, 2);
assert.equal(analytics.statusTotals.present, 2);
assert.equal(analytics.statusTotals.absent, 1);
assert.equal(analytics.statusTotals.unmarked, 1);
assert.equal(analytics.overallAttendanceRate, 50);
assert.equal(analytics.overallMarkingCompletion, 75);
assert.equal(analytics.daysWithMarks, 2);
assert.equal(analytics.fullyMarkedDays, 1);
assert.equal(analytics.dailySummaries[1].isHoliday, true);

const createWorkbook = () =>
  new Promise((resolve, reject) => {
    createAttendanceWorkbook(
      { term, className: "SSS1", students, dates, dayMap, recordMap },
      (error, result) => (error ? reject(error) : resolve(result)),
    );
  });

createWorkbook()
  .then(async ({ workbook, analytics: workbookAnalytics }) => {
    assert.equal(workbookAnalytics.overallAttendanceRate, 50);
    assert.equal(workbook.subarray(0, 2).toString(), "PK");
    const parsedWorkbook = XLSX.read(workbook, { type: "buffer" });
    assert.deepEqual(parsedWorkbook.SheetNames, [
      "Analytics",
      "Chart Data",
      "Overview",
      "Attendance Register",
      "Daily Summary",
      "Student Summary",
      "Monthly Summary",
    ]);
    const registerRows = XLSX.utils.sheet_to_json(
      parsedWorkbook.Sheets["Attendance Register"],
      { header: 1 },
    );
    assert.equal(registerRows[4][0], "A001");
    assert.equal(registerRows[4][3], "P");
    assert.equal(registerRows[4][4], "H");
    assert.equal(registerRows[4][5], "A");
    assert.equal(registerRows[4][6], 1);
    assert.equal(registerRows[4][7], 1);
    assert.equal(registerRows[4][10], 2);
    const dailyRows = XLSX.utils.sheet_to_json(
      parsedWorkbook.Sheets["Daily Summary"],
      { header: 1 },
    );
    assert.equal(dailyRows[2][3], "Yes");

    const zip = new JSZip();
    zip.load(workbook);
    const chartFiles = Object.keys(zip.files).filter((fileName) =>
      /^xl\/charts\/chart\d+\.xml$/.test(fileName),
    );
    assert.equal(chartFiles.length, 4);
    assert.match(zip.file("xl/charts/chart1.xml").asText(), /pieChart/);
    assert.match(zip.file("xl/charts/chart3.xml").asText(), /lineChart/);
    assert.match(zip.file("xl/charts/chart2.xml").asText(), /barChart/);
    assert.match(zip.file("xl/charts/chart1.xml").asText(), /'Chart Data'!/);
    chartFiles.forEach((fileName) => {
      assert.doesNotMatch(zip.file(fileName).asText(), /Table!/);
    });
    assert.match(zip.file("xl/worksheets/sheet4.xml").asText(), /autoFilter/);
    assert.match(
      zip.file("xl/worksheets/sheet4.xml").asText(),
      /pane xSplit="2" ySplit="4" topLeftCell="C5" activePane="bottomRight" state="frozen"/,
    );

    const emptyResult = await new Promise((resolve, reject) => {
      createAttendanceWorkbook(
        {
          term,
          className: "Empty",
          students: [],
          dates: [],
          dayMap: {},
          recordMap: {},
        },
        (error, result) => (error ? reject(error) : resolve(result)),
      );
    });
    const emptyWorkbook = XLSX.read(emptyResult.workbook, { type: "buffer" });
    assert.ok(emptyWorkbook.Sheets["Attendance Register"]);
    assert.equal(emptyResult.analytics.expectedMarks, 0);

    const registerHtml = await ejs.renderFile(
      "views/superadmin/attendance/register.ejs",
      {
        term: { ...term, session_id: 4 },
        className: "SSS1",
        weeks: [{ number: 1, dates, label: "Week 1" }],
        dates,
        displayAttendanceDate: (date) => `Tue ${date.slice(8)}`,
        dayMap,
        recordMap,
        analytics,
        studentSummaryMap: Object.fromEntries(
          analytics.studentSummaries.map((student) => [student.admission_no, student]),
        ),
        maleStudents: [students[0]],
        femaleStudents: [students[1]],
        unspecifiedStudents: [],
        error: null,
      },
    );
    assert.match(registerHtml, /Download Excel/);
    assert.match(registerHtml, /1 holiday/);
    assert.match(registerHtml, /data-week-jump="1"/);
    assert.match(registerHtml, /data-week-heading="1"/);
    console.log("Attendance workbook and analytics tests passed.");
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
