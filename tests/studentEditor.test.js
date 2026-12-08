const assert = require("node:assert/strict");
const sqlite3 = require("sqlite3").verbose();
const {
  getSelectedSubjectIds,
  saveStudentProfile,
} = require("../services/studentEditor");

const db = new sqlite3.Database(":memory:");

const exec = (sql) =>
  new Promise((resolve, reject) =>
    db.exec(sql, (error) => (error ? reject(error) : resolve())),
  );
const run = (sql, params = []) =>
  new Promise((resolve, reject) =>
    db.run(sql, params, (error) => (error ? reject(error) : resolve())),
  );
const get = (sql, params = []) =>
  new Promise((resolve, reject) =>
    db.get(sql, params, (error, row) => (error ? reject(error) : resolve(row))),
  );
const all = (sql, params = []) =>
  new Promise((resolve, reject) =>
    db.all(sql, params, (error, rows) =>
      error ? reject(error) : resolve(rows),
    ),
  );
const close = () =>
  new Promise((resolve, reject) =>
    db.close((error) => (error ? reject(error) : resolve())),
  );
const save = (student, subjectIds, sessionId = 2, oldAdmissionNo = "26001") =>
  new Promise((resolve, reject) =>
    saveStudentProfile(
      db,
      { oldAdmissionNo, student, sessionId, subjectIds },
      (error) => (error ? reject(error) : resolve()),
    ),
  );
const selected = (admissionNo, sessionId) =>
  new Promise((resolve, reject) =>
    getSelectedSubjectIds(db, admissionNo, sessionId, (error, subjectIds) =>
      error ? reject(error) : resolve(subjectIds),
    ),
  );

const student = (admissionNo, updates = {}) => ({
  admission_no: admissionNo,
  surname: "Student",
  middle_name: null,
  last_name: "Example",
  class_name: "SSS1",
  department: "Science",
  gender: "Female",
  phone_number: "08000000000",
  email: null,
  address: "School Road",
  state_of_origin: "Lagos",
  lga: "Ikeja",
  dob: "01/01/2010",
  club: null,
  society: null,
  passport_url: null,
  password_hash: "existing-password-hash",
  nin_hash: null,
  lassra_hash: null,
  nin_encrypted: null,
  lassra_encrypted: null,
  ...updates,
});

async function main() {
  try {
    await exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE students (
        admission_no TEXT PRIMARY KEY, surname TEXT NOT NULL, middle_name TEXT,
        last_name TEXT NOT NULL, class_name TEXT NOT NULL, department TEXT,
        gender TEXT, phone_number TEXT, email TEXT, address TEXT,
        state_of_origin TEXT, lga TEXT, dob TEXT, club TEXT, society TEXT,
        passport_url TEXT, password_hash TEXT, nin_hash TEXT, lassra_hash TEXT,
        nin_encrypted TEXT, lassra_encrypted TEXT
      );
      CREATE TABLE academic_sessions (
        session_id INTEGER PRIMARY KEY, session_name TEXT NOT NULL
      );
      CREATE TABLE academic_session_enrollments (
        session_id INTEGER NOT NULL, admission_no TEXT NOT NULL,
        class_name TEXT NOT NULL, department TEXT,
        UNIQUE(session_id, admission_no),
        FOREIGN KEY(admission_no) REFERENCES students(admission_no)
      );
      CREATE TABLE subjects (subject_id INTEGER PRIMARY KEY, subject_name TEXT);
      CREATE TABLE student_subject_selections (
        admission_no TEXT, subject_id INTEGER, session_id INTEGER,
        FOREIGN KEY(admission_no) REFERENCES students(admission_no),
        FOREIGN KEY(subject_id) REFERENCES subjects(subject_id)
      );
      CREATE TABLE student_scores (admission_no TEXT);
      CREATE TABLE class_teacher_remarks (
        admission_no TEXT,
        FOREIGN KEY(admission_no) REFERENCES students(admission_no)
      );
      CREATE TABLE attendance_records (
        admission_no TEXT,
        FOREIGN KEY(admission_no) REFERENCES students(admission_no)
      );
      INSERT INTO students (admission_no, surname, last_name, class_name, department, password_hash)
        VALUES ('26001', 'Student', 'Example', 'SSS1', 'Science', 'existing-password-hash');
      INSERT INTO academic_sessions VALUES (1, '2025/2026'), (2, '2026/2027');
      INSERT INTO academic_session_enrollments VALUES
        (1, '26001', 'SSS1', 'Science'),
        (2, '26001', 'SSS1', 'Science');
      INSERT INTO subjects VALUES (1, 'Historical'), (2, 'Old choice'),
        (3, 'Current choice'), (4, 'New choice');
      INSERT INTO student_subject_selections VALUES
        ('26001', 1, 1), ('26001', 2, 2), ('26001', 3, 2);
      INSERT INTO student_scores VALUES ('26001');
      INSERT INTO class_teacher_remarks VALUES ('26001');
      INSERT INTO attendance_records VALUES ('26001');
    `);

    assert.deepEqual(await selected("26001", 2), [2, 3]);
    await save(student("26001", {
      class_name: "SSS2",
      department: "Commercial",
    }), [3]);

    assert.deepEqual(await selected("26001", 2), [3]);
    assert.deepEqual(await selected("26001", 1), [1]);
    const updatedEnrollment = await get(
      `SELECT class_name, department FROM academic_session_enrollments
       WHERE admission_no = ? AND session_id = ?`,
      ["26001", 2],
    );
    assert.deepEqual(updatedEnrollment, {
      class_name: "SSS2",
      department: "Commercial",
    });
    const unchangedEnrollment = await get(
      `SELECT class_name, department FROM academic_session_enrollments
       WHERE admission_no = ? AND session_id = ?`,
      ["26001", 1],
    );
    assert.deepEqual(unchangedEnrollment, {
      class_name: "SSS1",
      department: "Science",
    });

    await save(student("26001"), []);
    assert.deepEqual(await selected("26001", 2), []);
    assert.deepEqual(await selected("26001", 1), [1]);

    await save(
      student("26002", { surname: "Updated", class_name: "SSS2" }),
      [4],
      2,
    );
    assert.equal(
      await get("SELECT admission_no FROM students WHERE admission_no = '26001'"),
      undefined,
    );
    assert.equal(
      (await get("SELECT password_hash FROM students WHERE admission_no = '26002'"))
        .password_hash,
      "existing-password-hash",
    );
    assert.deepEqual(await selected("26002", 1), [1]);
    assert.deepEqual(await selected("26002", 2), [4]);
    for (const table of [
      "academic_session_enrollments",
      "student_scores",
      "class_teacher_remarks",
      "attendance_records",
    ]) {
      assert.equal(
        await get(`SELECT admission_no FROM ${table} WHERE admission_no = '26002'`) !==
          undefined,
        true,
        `${table} should follow the changed admission number`,
      );
    }

    await assert.rejects(
      save(student("26002", { surname: "Must Roll Back" }), [999]),
    );
    assert.equal(
      (await get("SELECT surname FROM students WHERE admission_no = '26002'"))
        .surname,
      "Updated",
    );
    assert.deepEqual(await selected("26002", 2), [4]);

    console.log("Student edit persistence tests passed.");
  } finally {
    await close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
