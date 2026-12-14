const buildSubjectRanks = (rows) => {
  const rowsBySubject = new Map();
  (rows || []).forEach((row) => {
    const subjectId = String(row.subject_id);
    if (!rowsBySubject.has(subjectId)) rowsBySubject.set(subjectId, []);
    rowsBySubject.get(subjectId).push(row);
  });

  const ranksBySubject = new Map();
  rowsBySubject.forEach((subjectRows, subjectId) => {
    const ordered = subjectRows.slice().sort(
      (left, right) =>
        Number(right.total_score || 0) - Number(left.total_score || 0),
    );
    const ranks = new Map();
    ordered.forEach((row, index) => {
      const admissionNo = String(row.admission_no);
      const previous = ordered[index - 1];
      ranks.set(
        admissionNo,
        previous &&
          Number(previous.total_score || 0) ===
            Number(row.total_score || 0)
          ? ranks.get(String(previous.admission_no))
          : index + 1,
      );
    });
    ranksBySubject.set(subjectId, ranks);
  });

  return ranksBySubject;
};

const getSubjectRank = (ranksBySubject, subjectId, admissionNo) =>
  ranksBySubject.get(String(subjectId))?.get(String(admissionNo));

module.exports = { buildSubjectRanks, getSubjectRank };
