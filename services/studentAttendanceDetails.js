const buildAttendanceSummaries = (rows) => {
  const terms = new Map();

  (rows || []).forEach((row) => {
    if (!terms.has(row.term_id)) {
      terms.set(row.term_id, {
        term_id: row.term_id,
        term_name: row.term_name,
        term_number: row.term_number,
        session_name: row.session_name,
        records: new Map(),
      });
    }

    if (row.attendance_date && row.status) {
      terms.get(row.term_id).records.set(row.attendance_date, row.status);
    }
  });

  return Array.from(terms.values()).map((term) => {
    const attendanceRecords = Array.from(term.records.entries())
      .sort(([firstDate], [secondDate]) =>
        String(firstDate).localeCompare(String(secondDate)),
      )
      .map(([date, status]) => ({ date, status }));
    let currentStreak = 0;
    let maxStreak = 0;

    attendanceRecords.forEach(({ status }) => {
      if (status === "P") {
        currentStreak += 1;
        maxStreak = Math.max(maxStreak, currentStreak);
      } else {
        currentStreak = 0;
      }
    });

    const daysPresent = attendanceRecords.filter(
      ({ status }) => status === "P",
    ).length;
    const daysAbsent = attendanceRecords.filter(
      ({ status }) => status === "A",
    ).length;
    const daysRecorded = daysPresent + daysAbsent;

    return {
      term_id: term.term_id,
      term_name: term.term_name,
      term_number: term.term_number,
      session_name: term.session_name,
      days_present: daysPresent,
      days_absent: daysAbsent,
      days_recorded: daysRecorded,
      attendance_rate: daysRecorded
        ? Math.round((daysPresent / daysRecorded) * 100)
        : null,
      max_streak: maxStreak,
      attendance_records: attendanceRecords,
    };
  });
};

module.exports = { buildAttendanceSummaries };
