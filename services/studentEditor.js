const studentFields = [
  "surname",
  "middle_name",
  "last_name",
  "class_name",
  "department",
  "gender",
  "phone_number",
  "email",
  "address",
  "state_of_origin",
  "lga",
  "dob",
  "club",
  "society",
  "passport_url",
  "nin_hash",
  "lassra_hash",
  "nin_encrypted",
  "lassra_encrypted",
];

const admissionNumberTables = [
  "academic_session_enrollments",
  "student_subject_selections",
  "student_scores",
  "class_teacher_remarks",
  "attendance_records",
];

function getSelectedSubjectIds(db, admissionNo, sessionId, callback) {
  const sessionClause =
    sessionId == null ? "session_id IS NULL" : "session_id = ?";
  const params = sessionId == null ? [admissionNo] : [admissionNo, sessionId];

  db.all(
    `SELECT subject_id FROM student_subject_selections
     WHERE admission_no = ? AND ${sessionClause}`,
    params,
    (error, selections) => {
      if (error) return callback(error);
      callback(
        null,
        (selections || []).map((selection) => selection.subject_id),
      );
    },
  );
}

function saveStudentProfile(
  db,
  { oldAdmissionNo, student, sessionId, subjectIds },
  callback,
) {
  const newAdmissionNo = student.admission_no;
  const studentValues = studentFields.map((field) => student[field] ?? null);
  const updateStudent = (done) => {
    db.run(
      `UPDATE students SET ${studentFields.map((field) => `${field} = ?`).join(", ")}
       WHERE admission_no = ?`,
      [...studentValues, oldAdmissionNo],
      done,
    );
  };

  db.serialize(() => {
    const rollback = (error) => {
      db.run("ROLLBACK", (rollbackError) => callback(error || rollbackError));
    };

    const finish = () => {
      db.run("COMMIT", (error) => {
        if (error) return rollback(error);
        callback(null);
      });
    };

    const updateSessionEnrollment = () => {
      if (sessionId == null) return replaceSubjectSelections();
      db.run(
        `UPDATE academic_session_enrollments
         SET class_name = ?, department = ?
         WHERE admission_no = ? AND session_id = ?`,
        [student.class_name, student.department, newAdmissionNo, sessionId],
        (error) => {
          if (error) return rollback(error);
          replaceSubjectSelections();
        },
      );
    };

    const replaceSubjectSelections = () => {
      const sessionClause =
        sessionId == null ? "session_id IS NULL" : "session_id = ?";
      const params =
        sessionId == null
          ? [newAdmissionNo]
          : [newAdmissionNo, sessionId];

      db.run(
        `DELETE FROM student_subject_selections
         WHERE admission_no = ? AND ${sessionClause}`,
        params,
        (error) => {
          if (error) return rollback(error);
          insertSubjectSelection(0);
        },
      );
    };

    const insertSubjectSelection = (index) => {
      if (index >= subjectIds.length) return finish();
      db.run(
        `INSERT OR IGNORE INTO student_subject_selections
         (admission_no, subject_id, session_id) VALUES (?, ?, ?)`,
        [newAdmissionNo, subjectIds[index], sessionId],
        (error) => {
          if (error) return rollback(error);
          insertSubjectSelection(index + 1);
        },
      );
    };

    const migrateAdmissionNumber = () => {
      if (newAdmissionNo === oldAdmissionNo) return updateStudentAndSession();

      const columns = [
        "admission_no",
        ...studentFields,
        "password_hash",
      ];
      const values = [newAdmissionNo, ...studentValues, student.password_hash ?? null];
      db.run(
        `INSERT INTO students (${columns.join(", ")})
         VALUES (${columns.map(() => "?").join(", ")})`,
        values,
        (error) => {
          if (error) return rollback(error);
          updateAdmissionNumberReferences(0);
        },
      );
    };

    const updateAdmissionNumberReferences = (index) => {
      if (index >= admissionNumberTables.length) {
        return db.run(
          "DELETE FROM students WHERE admission_no = ?",
          [oldAdmissionNo],
          (error) => {
            if (error) return rollback(error);
            updateSessionEnrollment();
          },
        );
      }

      db.run(
        `UPDATE ${admissionNumberTables[index]}
         SET admission_no = ? WHERE admission_no = ?`,
        [newAdmissionNo, oldAdmissionNo],
        (error) => {
          if (error) return rollback(error);
          updateAdmissionNumberReferences(index + 1);
        },
      );
    };

    const updateStudentAndSession = () => {
      if (newAdmissionNo !== oldAdmissionNo) return updateSessionEnrollment();
      updateStudent((error) => {
        if (error) return rollback(error);
        updateSessionEnrollment();
      });
    };

    db.run("BEGIN TRANSACTION", (error) => {
      if (error) return callback(error);
      migrateAdmissionNumber();
    });
  });
}

module.exports = { getSelectedSubjectIds, saveStudentProfile };
