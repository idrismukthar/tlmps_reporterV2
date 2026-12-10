const XLSXChart = require("xlsx-chart");
const JSZip = require("jszip");

const escapeXml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const columnName = (columnNumber) => {
  let number = columnNumber;
  let name = "";
  while (number > 0) {
    const remainder = (number - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    number = Math.floor((number - 1) / 26);
  }
  return name;
};

const attendancePercentage = (count, total) =>
  total > 0 ? Math.round((count / total) * 10000) / 100 : 0;

const studentName = (student) =>
  [student.surname, student.middle_name, student.last_name].filter(Boolean).join(" ");

const normalizedGender = (gender) => {
  const value = String(gender || "").trim().toUpperCase();
  if (["M", "MALE"].includes(value)) return "Male";
  if (["F", "FEMALE"].includes(value)) return "Female";
  return "Unspecified";
};

const buildAttendanceAnalytics = ({ students, dates, dayMap, recordMap }) => {
  const expectedDates = dates.filter(
    (date) => !(dayMap[date] && dayMap[date].is_holiday),
  );
  const studentSummaries = students.map((student) => {
    let present = 0;
    let absent = 0;
    let unmarked = 0;
    let holidays = 0;
    dates.forEach((date) => {
      if (dayMap[date] && dayMap[date].is_holiday) {
        holidays += 1;
        return;
      }
      const status = recordMap[`${date}:${student.admission_no}`];
      if (status === "P") present += 1;
      else if (status === "A") absent += 1;
      else unmarked += 1;
    });
    const expectedDays = expectedDates.length;
    return {
      ...student,
      fullName: studentName(student),
      normalizedGender: normalizedGender(student.gender),
      present,
      absent,
      unmarked,
      holidays,
      expectedDays,
      attendanceRate: attendancePercentage(present, expectedDays),
      absenceRate: attendancePercentage(absent, expectedDays),
      markingCompletion: attendancePercentage(present + absent, expectedDays),
    };
  });

  const dailySummaries = dates.map((date, index) => {
    const isHoliday = Boolean(dayMap[date] && dayMap[date].is_holiday);
    const present = isHoliday
      ? 0
      : students.filter((student) => recordMap[`${date}:${student.admission_no}`] === "P").length;
    const absent = isHoliday
      ? 0
      : students.filter((student) => recordMap[`${date}:${student.admission_no}`] === "A").length;
    const unmarked = isHoliday ? 0 : Math.max(0, students.length - present - absent);
    return {
      date,
      week: `Week ${Math.floor(index / 5) + 1}`,
      weekday: new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" }),
      isHoliday,
      holidayName: isHoliday ? dayMap[date].holiday_name || "Holiday" : "",
      enrolled: students.length,
      present,
      absent,
      unmarked,
      attendanceRate: isHoliday ? 0 : attendancePercentage(present, students.length),
      markingCompletion: isHoliday ? 0 : attendancePercentage(present + absent, students.length),
    };
  });

  const weeklyGroups = new Map();
  dailySummaries.forEach((day) => {
    if (day.isHoliday) return;
    if (!weeklyGroups.has(day.week)) {
      weeklyGroups.set(day.week, { week: day.week, present: 0, absent: 0, unmarked: 0, enrolledDays: 0 });
    }
    const week = weeklyGroups.get(day.week);
    week.present += day.present;
    week.absent += day.absent;
    week.unmarked += day.unmarked;
    week.enrolledDays += day.enrolled;
  });
  const weeklySummaries = Array.from(weeklyGroups.values()).map((week) => ({
    ...week,
    attendanceRate: attendancePercentage(week.present, week.enrolledDays),
    markingCompletion: attendancePercentage(
      week.present + week.absent,
      week.enrolledDays,
    ),
  }));

  const monthlyGroups = new Map();
  dailySummaries.forEach((day) => {
    const month = day.date.slice(0, 7);
    if (!monthlyGroups.has(month)) {
      monthlyGroups.set(month, { month, schoolDays: 0, present: 0, absent: 0, unmarked: 0, enrolledDays: 0 });
    }
    const summary = monthlyGroups.get(month);
    if (day.isHoliday) return;
    summary.schoolDays += 1;
    summary.present += day.present;
    summary.absent += day.absent;
    summary.unmarked += day.unmarked;
    summary.enrolledDays += day.enrolled;
  });
  const monthlySummaries = Array.from(monthlyGroups.values()).map((month) => ({
    ...month,
    attendanceRate: attendancePercentage(month.present, month.enrolledDays),
    markingCompletion: attendancePercentage(
      month.present + month.absent,
      month.enrolledDays,
    ),
  }));

  const statusTotals = studentSummaries.reduce(
    (totals, student) => ({
      present: totals.present + student.present,
      absent: totals.absent + student.absent,
      unmarked: totals.unmarked + student.unmarked,
      holidays: totals.holidays + student.holidays,
    }),
    { present: 0, absent: 0, unmarked: 0, holidays: 0 },
  );
  const expectedMarks = students.length * expectedDates.length;
  const schoolDaySummaries = dailySummaries.filter((day) => !day.isHoliday);
  const averageDailyAttendance = schoolDaySummaries.length
    ? Math.round(
        (schoolDaySummaries.reduce((total, day) => total + day.attendanceRate, 0) /
          schoolDaySummaries.length) *
          100,
      ) / 100
    : 0;
  const daysWithMarks = schoolDaySummaries.filter(
    (day) => day.present + day.absent > 0,
  ).length;
  const fullyMarkedDays = schoolDaySummaries.filter(
    (day) => day.markingCompletion === 100,
  ).length;
  const genderSummaries = ["Male", "Female", "Unspecified"].map((gender) => {
    const group = studentSummaries.filter((student) => student.normalizedGender === gender);
    const present = group.reduce((total, student) => total + student.present, 0);
    const expected = group.reduce((total, student) => total + student.expectedDays, 0);
    return {
      gender,
      students: group.length,
      present,
      absent: group.reduce((total, student) => total + student.absent, 0),
      attendanceRate: attendancePercentage(present, expected),
    };
  });

  return {
    expectedDates,
    studentSummaries,
    dailySummaries,
    weeklySummaries,
    monthlySummaries,
    genderSummaries,
    statusTotals,
    expectedMarks,
    overallAttendanceRate: attendancePercentage(statusTotals.present, expectedMarks),
    overallMarkingCompletion: attendancePercentage(
      statusTotals.present + statusTotals.absent,
      expectedMarks,
    ),
    averageDailyAttendance,
    daysWithMarks,
    fullyMarkedDays,
  };
};

const makeSheetXml = (
  rows,
  { headerRow = 1, freezeColumns = 0, autoFilter = true } = {},
) => {
  const maxColumns = Math.max(1, ...rows.map((row) => row.length));
  const maxRows = Math.max(1, rows.length);
  const cells = rows
    .map((row, rowIndex) => {
      const rowNumber = rowIndex + 1;
      const cellXml = row
        .map((value, columnIndex) => {
          if (value === null || value === undefined || value === "") return "";
          const address = `${columnName(columnIndex + 1)}${rowNumber}`;
          const styleId = rowNumber === headerRow ? 1 : rowNumber === 1 && headerRow > 1 ? 2 : 0;
          const style = styleId ? ` s="${styleId}"` : "";
          if (typeof value === "number" && Number.isFinite(value)) {
            return `<c r="${address}"${style}><v>${value}</v></c>`;
          }
          return `<c r="${address}"${style} t="inlineStr"><is><t>${escapeXml(value)}</t></is></c>`;
        })
        .join("");
      return `<row r="${rowNumber}">${cellXml}</row>`;
    })
    .join("");
  const widths = Array.from({ length: maxColumns }, (_, index) => {
    const values = rows.map((row) => String(row[index] ?? ""));
    const width = Math.min(42, Math.max(12, ...values.map((value) => value.length + 2)));
    return `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`;
  }).join("");
  const filter = autoFilter && maxRows >= headerRow
    ? `<autoFilter ref="A${headerRow}:${columnName(maxColumns)}${maxRows}"/>`
    : "";
  const topLeftCell = `${columnName(freezeColumns + 1)}${headerRow + 1}`;
  const activePane = freezeColumns > 0 ? "bottomRight" : "bottomLeft";
  const selections = freezeColumns > 0
    ? `<selection pane="topRight"/><selection pane="bottomLeft"/><selection pane="bottomRight" activeCell="${topLeftCell}" sqref="${topLeftCell}"/>`
    : `<selection pane="bottomLeft" activeCell="${topLeftCell}" sqref="${topLeftCell}"/>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<dimension ref="A1:${columnName(maxColumns)}${maxRows}"/>
<sheetViews><sheetView workbookViewId="0"><pane${freezeColumns ? ` xSplit="${freezeColumns}"` : ""} ySplit="${headerRow}" topLeftCell="${topLeftCell}" activePane="${activePane}" state="frozen"/>${selections}</sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="18"/><cols>${widths}</cols><sheetData>${cells}</sheetData>${filter}<pageMargins left="0.25" right="0.25" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>
</worksheet>`;
};

const addDataWorksheets = (buffer, sheets) => {
  const zip = new JSZip();
  zip.load(buffer);
  const workbookXml = zip.file("xl/workbook.xml").asText()
    .replace('name="Chart"', 'name="Analytics"')
    .replace('name="Table"', 'name="Chart Data"');
  const workbookRels = zip.file("xl/_rels/workbook.xml.rels").asText();
  const contentTypes = zip.file("[Content_Types].xml").asText();
  const stylesXml = zip.file("xl/styles.xml").asText()
    .replace('<fonts count="1">', '<fonts count="3">')
    .replace("</fonts>", '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF3B1C56"/><name val="Calibri"/></font></fonts>')
    .replace('<fills count="2">', '<fills count="4">')
    .replace("</fills>", '<fill><patternFill patternType="solid"><fgColor rgb="FF3B1C56"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEBE3F7"/><bgColor indexed="64"/></patternFill></fill></fills>')
    .replace('<cellXfs count="1">', '<cellXfs count="3">')
    .replace("</cellXfs>", '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0"><alignment vertical="center" wrapText="1"/></xf></cellXfs>');
  const chartFiles = Object.keys(zip.files).filter((fileName) =>
    /^xl\/charts\/chart\d+\.xml$/.test(fileName),
  );
  chartFiles.forEach((fileName) => {
    const chartXml = zip.file(fileName).asText().replace(/Table!/g, "'Chart Data'!");
    zip.file(fileName, chartXml);
  });
  const relationshipIds = Array.from(workbookRels.matchAll(/Id="rId(\d+)"/g), (match) =>
    Number(match[1]),
  );
  let relationshipId = Math.max(0, ...relationshipIds) + 1;
  const existingSheetIds = Array.from(workbookXml.matchAll(/sheetId="(\d+)"/g), (match) =>
    Number(match[1]),
  );
  let sheetId = Math.max(0, ...existingSheetIds) + 1;
  const newSheets = [];
  const newRelationships = [];
  const newOverrides = [];

  sheets.forEach(({ name, rows, headerRow, freezeColumns }) => {
    const id = sheetId++;
    const relId = `rId${relationshipId++}`;
    const fileName = `xl/worksheets/sheet${id}.xml`;
    zip.file(fileName, makeSheetXml(rows, { headerRow, freezeColumns }));
    newSheets.push(`<sheet name="${escapeXml(name)}" sheetId="${id}" r:id="${relId}"/>`);
    newRelationships.push(
      `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${id}.xml"/>`,
    );
    newOverrides.push(
      `<Override PartName="/${fileName}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    );
  });

  zip.file(
    "xl/workbook.xml",
    workbookXml.replace("</sheets>", `${newSheets.join("")}</sheets>`),
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    workbookRels.replace("</Relationships>", `${newRelationships.join("")}</Relationships>`),
  );
  zip.file(
    "[Content_Types].xml",
    contentTypes.replace("</Types>", `${newOverrides.join("")}</Types>`),
  );
  zip.file("xl/styles.xml", stylesXml);
  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
};

const replaceChartPart = (workbookBuffer, sourceBuffer, chartIndex, rowOffset) => {
  const workbookZip = new JSZip();
  workbookZip.load(workbookBuffer);
  const sourceZip = new JSZip();
  sourceZip.load(sourceBuffer);
  const sourceChart = sourceZip.file("xl/charts/chart1.xml");
  if (!sourceChart) throw new Error("Generated chart file is missing.");
  const chartXml = sourceChart
    .asText()
    .replace(/<c:f>([\s\S]*?)<\/c:f>/g, (match, formula) =>
      `<c:f>${formula.replace(/Table!/g, "'Chart Data'!").replace(/\$(\d+)/g, (_, row) => `$${Number(row) + rowOffset}`)}</c:f>`,
    );
  workbookZip.file(`xl/charts/chart${chartIndex}.xml`, chartXml);
  return workbookZip.generate({ type: "nodebuffer", compression: "DEFLATE" });
};

const workbookCharts = ({ analytics, className }) => {
  const dailyFields = analytics.dailySummaries.map((day) => day.date);
  const weeklyFields = analytics.weeklySummaries.map((week) => week.week);
  const studentRows = analytics.studentSummaries
    .slice()
    .sort((left, right) => right.attendanceRate - left.attendanceRate)
    .slice(0, 20);
  const studentFields = studentRows.map((student) =>
    `${student.fullName} (${student.admission_no})`,
  );
  const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
  const weekdayFields = weekdays;
  const weekdayAbsences = Object.fromEntries(weekdays.map((day) => [day, 0]));
  analytics.dailySummaries.forEach((day) => {
    if (Object.hasOwn(weekdayAbsences, day.weekday) && !day.isHoliday) {
      weekdayAbsences[day.weekday] += day.absent;
    }
  });

  const safeDailyFields = dailyFields.length ? dailyFields : ["No school days"];
  const safeWeeklyFields = weeklyFields.length ? weeklyFields : ["No school weeks"];
  const safeStudentFields = studentFields.length ? studentFields : ["No enrolled students"];

  return [
    {
      chart: "column",
      chartTitle: `${className}: daily attendance marks`,
      titles: ["Present", "Absent"],
      fields: safeDailyFields,
      data: {
        Present: analytics.dailySummaries.length
          ? Object.fromEntries(analytics.dailySummaries.map((day) => [day.date, day.present]))
          : { "No school days": 0 },
        Absent: analytics.dailySummaries.length
          ? Object.fromEntries(analytics.dailySummaries.map((day) => [day.date, day.absent]))
          : { "No school days": 0 },
      },
    },
    {
      chart: "column",
      chartTitle: `${className}: weekly attendance rate`,
      titles: ["Attendance rate (%)"],
      fields: safeWeeklyFields,
      data: {
        "Attendance rate (%)": analytics.weeklySummaries.length
          ? Object.fromEntries(
              analytics.weeklySummaries.map((week) => [week.week, week.attendanceRate]),
            )
          : { "No school weeks": 0 },
      },
    },
    {
      chart: "column",
      chartTitle: `${className}: highest student attendance rates`,
      titles: ["Attendance rate (%)"],
      fields: safeStudentFields,
      data: {
        "Attendance rate (%)": studentRows.length
          ? Object.fromEntries(
              studentRows.map((student) => [
                `${student.fullName} (${student.admission_no})`,
                student.attendanceRate,
              ]),
            )
          : { "No enrolled students": 0 },
      },
    },
    {
      chart: "column",
      chartTitle: `${className}: absences by weekday`,
      titles: ["Absent marks"],
      fields: weekdayFields,
      data: { "Absent marks": weekdayAbsences },
    },
  ];
};

const createAttendanceWorkbook = (
  { term, className, students, dates, dayMap, recordMap },
  callback,
) => {
  const analytics = buildAttendanceAnalytics({ students, dates, dayMap, recordMap });
  const registerHeaders = [
    "Admission number",
    "Student name",
    "Gender",
    ...dates.map((date) =>
      dayMap[date] && dayMap[date].is_holiday ? `${date} (Holiday)` : date,
    ),
    "Present days",
    "Absent days",
    "Unmarked school days",
    "Holiday days",
    "Expected school days",
    "Attendance rate (%)",
    "Absence rate (%)",
    "Marking completion (%)",
  ];
  const registerRows = [
    [`${className} — Attendance Register`],
    [`${term.session_name} | ${term.term_name} | ${term.resumption_date || "—"} to ${term.vacation_date || "—"}`],
    [`Generated: ${new Date().toISOString().slice(0, 10)} | P = Present, A = Absent, - = Not marked, H = Holiday`],
    registerHeaders,
    ...analytics.studentSummaries.map((student) => [
      student.admission_no,
      student.fullName,
      student.normalizedGender,
      ...dates.map((date) =>
        dayMap[date] && dayMap[date].is_holiday
          ? "H"
          : recordMap[`${date}:${student.admission_no}`] || "-",
      ),
      student.present,
      student.absent,
      student.unmarked,
      student.holidays,
      student.expectedDays,
      student.attendanceRate,
      student.absenceRate,
      student.markingCompletion,
    ]),
  ];
  const dailyRows = [
    [
      "Date",
      "Week",
      "Weekday",
      "Holiday",
      "Holiday name",
      "Enrolled students",
      "Present",
      "Absent",
      "Unmarked",
      "Attendance rate (%)",
      "Marking completion (%)",
    ],
    ...analytics.dailySummaries.map((day) => [
      day.date,
      day.week,
      day.weekday,
      day.isHoliday ? "Yes" : "No",
      day.holidayName,
      day.enrolled,
      day.present,
      day.absent,
      day.unmarked,
      day.attendanceRate,
      day.markingCompletion,
    ]),
  ];
  const studentRows = [
    [
      "Admission number",
      "Student name",
      "Gender",
      "Present days",
      "Absent days",
      "Unmarked school days",
      "Holiday days",
      "Expected school days",
      "Attendance rate (%)",
      "Absence rate (%)",
      "Marking completion (%)",
    ],
    ...analytics.studentSummaries.map((student) => [
      student.admission_no,
      student.fullName,
      student.normalizedGender,
      student.present,
      student.absent,
      student.unmarked,
      student.holidays,
      student.expectedDays,
      student.attendanceRate,
      student.absenceRate,
      student.markingCompletion,
    ]),
  ];
  const monthlyRows = [
    [
      "Month",
      "School days",
      "Enrolled student-days",
      "Present marks",
      "Absent marks",
      "Unmarked student-days",
      "Attendance rate (%)",
      "Marking completion (%)",
    ],
    ...analytics.monthlySummaries.map((month) => [
      month.month,
      month.schoolDays,
      month.enrolledDays,
      month.present,
      month.absent,
      month.unmarked,
      month.attendanceRate,
      month.markingCompletion,
    ]),
  ];
  const genderRows = [
    ["Gender", "Students", "Present marks", "Absent marks", "Attendance rate (%)"],
    ...analytics.genderSummaries.map((gender) => [
      gender.gender,
      gender.students,
      gender.present,
      gender.absent,
      gender.attendanceRate,
    ]),
  ];
  const summaryRows = [
    ["Attendance Overview", `${term.session_name} | ${term.term_name} | ${className}`],
    ["Metric", "Value"],
    ["Enrolled students", students.length],
    ["Weekdays in term", dates.length],
    ["Recorded holidays", new Set(dates.filter((date) => dayMap[date] && dayMap[date].is_holiday)).size],
    ["Expected school days", analytics.expectedDates.length],
    ["Expected student attendance marks", analytics.expectedMarks],
    ["Present marks", analytics.statusTotals.present],
    ["Absent marks", analytics.statusTotals.absent],
    ["Unmarked school-day marks", analytics.statusTotals.unmarked],
    ["Attendance rate (%)", analytics.overallAttendanceRate],
    ["Marking completion (%)", analytics.overallMarkingCompletion],
    ["Average daily attendance (%)", analytics.averageDailyAttendance],
    ["School days with marks", analytics.daysWithMarks],
    ["Fully marked school days", analytics.fullyMarkedDays],
    [],
    ...genderRows,
  ];

  const charts = workbookCharts({ analytics, className });
  const chart = new XLSXChart();
  chart.generate({ charts, type: "nodebuffer" }, (error, initialChartBuffer) => {
    if (error) return callback(error);
    const pieChart = new XLSXChart();
    pieChart.generate(
      {
        chart: "pie",
        chartTitle: `${className}: attendance status`,
        titles: ["Marks"],
        fields: ["Present", "Absent", "Unmarked"],
        data: {
          Marks: {
            Present: analytics.statusTotals.present,
            Absent: analytics.statusTotals.absent,
            Unmarked: analytics.statusTotals.unmarked,
          },
        },
        type: "nodebuffer",
      },
      (pieError, pieBuffer) => {
        if (pieError) return callback(pieError);
        const lineChart = new XLSXChart();
        lineChart.generate(
          {
            chart: "line",
            chartTitle: `${className}: weekly attendance rate`,
            titles: ["Attendance rate (%)"],
            fields: analytics.weeklySummaries.length
              ? analytics.weeklySummaries.map((week) => week.week)
              : ["No school weeks"],
            data: {
              "Attendance rate (%)": analytics.weeklySummaries.length
                ? Object.fromEntries(
                    analytics.weeklySummaries.map((week) => [week.week, week.attendanceRate]),
                  )
                : { "No school weeks": 0 },
            },
            type: "nodebuffer",
          },
          (lineError, lineBuffer) => {
            if (lineError) return callback(lineError);
            try {
              const pieMerged = replaceChartPart(initialChartBuffer, pieBuffer, 1, 1);
              const lineTableOffset = charts
                .slice(0, 2)
                .reduce((offset, current) => offset + 3 + current.fields.length, 1);
              const chartsWithLine = replaceChartPart(
                pieMerged,
                lineBuffer,
                3,
                lineTableOffset,
              );
              const workbook = addDataWorksheets(chartsWithLine, [
                { name: "Overview", rows: summaryRows, headerRow: 2 },
                {
                  name: "Attendance Register",
                  rows: registerRows,
                  headerRow: 4,
                  freezeColumns: 2,
                },
                { name: "Daily Summary", rows: dailyRows, headerRow: 1 },
                { name: "Student Summary", rows: studentRows, headerRow: 1 },
                { name: "Monthly Summary", rows: monthlyRows, headerRow: 1 },
              ]);
              callback(null, { workbook, analytics });
            } catch (workbookError) {
              callback(workbookError);
            }
          },
        );
      },
    );
  });
};

module.exports = {
  buildAttendanceAnalytics,
  createAttendanceWorkbook,
};
