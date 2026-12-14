const assert = require("node:assert/strict");
const {
  buildSubjectRanks,
  getSubjectRank,
} = require("../services/subjectRanking");

const ranks = buildSubjectRanks([
  { subject_id: 7, admission_no: 1001, total_score: 90 },
  { subject_id: "7", admission_no: "1002", total_score: 80 },
  { subject_id: 7, admission_no: "1003", total_score: 80 },
  { subject_id: "8", admission_no: "1001", total_score: 60 },
]);

assert.equal(getSubjectRank(ranks, "7", "1001"), 1);
assert.equal(getSubjectRank(ranks, 7, 1002), 2);
assert.equal(getSubjectRank(ranks, 7, "1003"), 2);
assert.equal(getSubjectRank(ranks, 8, 1001), 1);
assert.equal(getSubjectRank(ranks, 9, 1001), undefined);
console.log("subjectRanking test passed");
