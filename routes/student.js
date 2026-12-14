const express = require("express");
const router = express.Router();
const db = require("../config/db");
const bcrypt = require("bcryptjs");
const {
  signInStudent,
  initialStudentPassword,
  InvalidStudentCredentialsError,
} = require("../services/studentAuth");
const { calculatePromotionOutcome } = require("../services/promotion");
const { getStudentAttendanceSummary } = require("../services/attendanceSummary");
const { resolvePassportUrl } = require("../services/passportStorage");
const {
  buildAttendanceSummaries,
} = require("../services/studentAttendanceDetails");
const {
  buildSubjectRanks,
  getSubjectRank,
} = require("../services/subjectRanking");

const renderLogin = (res, error = null, success = null) =>
  res.render("student/login", { error, success });

const requireStudent = (req, res, next) => {
  if (req.session && req.session.student) return next();
  res.redirect("/login");
};

const studentFor = (req, callback) => {
  db.get(
    `SELECT * FROM students WHERE admission_no = ?`,
    [req.session.student.admission_no],
    callback,
  );
};

const legacyStudent = (student) => ({
  ...student,
  Name: [student.surname, student.middle_name, student.last_name]
    .filter(Boolean)
    .join(" "),
  Admission_no: student.admission_no,
  Class: student.class_name,
  Sex: student.gender,
  Passport: student.passport_url,
});

const ordinal = (number) => {
  const value = number % 100;
  const suffix =
    value >= 11 && value <= 13
      ? "th"
      : { 1: "st", 2: "nd", 3: "rd" }[number % 10] || "th";
  return `${number}${suffix}`;
};

const gradePoints = (score, isSenior) => {
  if (isSenior) {
    if (score >= 75) return 9;
    if (score >= 71) return 8;
    if (score >= 65) return 7;
    if (score >= 61) return 6;
    if (score >= 55) return 5;
    if (score >= 50) return 4;
    if (score >= 45) return 3;
    if (score >= 40) return 2;
    return 1;
  }
  if (score >= 70) return 5;
  if (score >= 60) return 4;
  if (score >= 50) return 3;
  if (score >= 45) return 2;
  return 1;
};

const seniorGradePoint = (score) => {
  if (score >= 75) return 5;
  if (score >= 71) return 4.5;
  if (score >= 65) return 4;
  if (score >= 61) return 3.5;
  if (score >= 55) return 3;
  if (score >= 50) return 2.5;
  if (score >= 45) return 2;
  if (score >= 40) return 1;
  return 0;
};

// A LEFT JOIN produces `score_id: null` for an unentered score.  Do not turn
// that into a zero/fail for GPA or let one entered subject stand in for a term.
// Test/legacy rows without a score_id field are treated as recorded values.
const hasRecordedScore = (row) =>
  !Object.prototype.hasOwnProperty.call(row || {}, "score_id") ||
  row.score_id != null;

const hasCompleteTermScores = (rows) =>
  Array.isArray(rows) && rows.length > 0 && rows.every(hasRecordedScore);

const resolveStudentPassport = async (student) => {
  let timeout;
  try {
    const passportPromise = resolvePassportUrl(student.passport_url);
    const timeoutPromise = new Promise((_, reject) => {
      timeout = setTimeout(
        () => reject(new Error("Passport URL resolution timed out.")),
        5000,
      );
    });
    return {
      ...student,
      passport_url: await Promise.race([passportPromise, timeoutPromise]),
    };
  } catch (error) {
    console.error(
      "Could not resolve student passport image:",
      error instanceof Error ? error.message : "unknown error",
    );
    return { ...student, passport_url: null };
  } finally {
    clearTimeout(timeout);
  }
};

const calculateGpa = (rows) => {
  if (!hasCompleteTermScores(rows)) {
    return { qualityPoints: 0, units: 0, value: null, complete: false };
  }
  const scoredRows = rows;
  const totals = scoredRows.reduce(
    (result, row) => {
      const units = Number(row.unit_weight) > 0 ? Number(row.unit_weight) : 1;
      const qualityPoints =
        seniorGradePoint(Number(row.total_score || 0)) * units;
      result.qualityPoints += qualityPoints;
      result.units += units;
      return result;
    },
    { qualityPoints: 0, units: 0 },
  );
  return {
    ...totals,
    value: totals.units ? totals.qualityPoints / totals.units : null,
    complete: true,
  };
};

const calculateTermAveragePercent = (rows) => {
  if (!hasCompleteTermScores(rows)) return null;
  const scoredRows = rows;

  const totalMarksObtained = scoredRows.reduce(
    (total, row) => total + Number(row.total_score || 0),
    0,
  );
  const maxObtainable = scoredRows.length * 100;

  if (!maxObtainable) return null;
  return (totalMarksObtained / maxObtainable) * 100;
};

const buildPromotionMessage = (currentClass, cumulativeAverage) => {
  const className = String(currentClass || "")
    .trim()
    .toUpperCase();
  const average = Number(cumulativeAverage || 0);

  if (!className) return null;

  if (average < 51) {
    return `You are advised to repeat ${className}`;
  }

  const nextClassMap = {
    JSS1: "JSS2",
    JSS2: "JSS3",
    JSS3: "Congratulations on finishing Junior Secondary School! You have been promoted to SSS1",
    SSS1: "SSS2",
    SSS2: "SSS3",
    SSS3: "Congratulations on completing Secondary School! You have successfully completed your Secondary Education.",
  };

  if (nextClassMap[className]) {
    const nextClass = nextClassMap[className];
    if (className === "JSS3" || className === "SSS3") {
      return nextClass;
    }
    return `Congratulations! You have been promoted to ${nextClass}`;
  }

  return "Congratulations! You have been promoted to the next class";
};

const buildPrincipalRemark = (
  average,
  rank,
  weakSubjects,
  studentKey = "",
  studentName = "",
  className = "",
  termName = "",
) => {
  const avg = Number(average || 0);
  const rankNumber = Number(rank || 0);
  const subjectList = [
    ...new Set(
      (weakSubjects || [])
        .filter(Boolean)
        .map((subject) => String(subject).trim())
        .filter(Boolean),
    ),
  ].slice(0, 3);

  const comments =
    avg >= 80
      ? [
          "Congratulations on an exceptional performance this term. Your hard work and discipline are producing excellent results. Keep reaching for greater heights.",
          "Excellent work this term. You have shown impressive commitment to your studies and a commendable desire to succeed. Maintain this standard.",
          "You have delivered an outstanding performance this term. Your dedication is clearly reflected in your results. Keep up the excellent work.",
          "This is a remarkable result. Your focus, consistency, and determination deserve great commendation. Continue to lead by example.",
          "Congratulations on your brilliant performance. You have demonstrated a strong understanding of your work and admirable academic discipline.",
          "You have performed excellently this term. Your results show that sincere effort and regular preparation bring rewarding outcomes. Keep aiming higher.",
          "What an impressive performance this term. You have made excellent use of your abilities and should be proud of this achievement.",
          "Your performance is truly commendable. You have displayed confidence, diligence, and a strong commitment to academic excellence.",
          "Congratulations on a distinguished result. Your persistence and positive attitude have made a meaningful difference in your academic work.",
          "You have achieved a superb performance this term. Continue with this level of seriousness and you will accomplish even more.",
        ]
      : avg >= 59
        ? [
            "You have had a very good term and your steady effort is commendable. Continue working consistently to reach an even higher level.",
            "This is a good performance. Your determination is showing in your results, and greater focus will help you make an excellent improvement.",
            "You have achieved a commendable result this term. Keep revising regularly and remain focused so that you can achieve even more next term.",
            "Your result is encouraging and reflects good effort. With stronger consistency and attention to detail, you can move closer to excellence.",
            "Well done on a good performance this term. Do not become complacent; keep building on this foundation through regular study.",
            "You have shown a good level of commitment to your studies. Continue to work hard and aim for a stronger result next term.",
            "This is a pleasing performance. Your effort is evident, and a little more concentration and persistence will help you improve further.",
            "You have performed well this term. Keep asking questions, revising your lessons, and applying yourself more consistently.",
            "Your results show promising ability and a solid foundation. Stay disciplined in your preparation and you can achieve a much higher result.",
            "You have done well this term. Continue working diligently to turn this good performance into an excellent one.",
          ]
        : [
            "Your performance this term is encouraging, but you need to apply yourself more consistently. With greater effort, you can make a strong improvement next term.",
            "You have the ability to do better. Please devote more time to revision, complete your work diligently, and remain focused in class.",
            "There is room for improvement in your performance. A more serious study routine and regular practice will help you achieve better results.",
            "Your result shows that you can improve with greater commitment. Work harder, seek help when necessary, and prepare more thoroughly for assessments.",
            "You made an effort this term, but you must be more consistent in your studies. Stay focused and work steadily toward a better result.",
            "This performance can improve considerably. Take your lessons seriously, revise often, and do not hesitate to ask your teachers for guidance.",
            "You have made a beginning, but more determination is needed. With discipline and sustained effort, you can produce a much stronger performance.",
            "Your academic work requires more attention next term. Set clear study goals, practise regularly, and remain committed to improving.",
            "You are capable of achieving more than this result shows. Increase your effort, strengthen your preparation, and approach your studies with confidence.",
            "Keep working toward improvement. Greater concentration in class and a regular revision timetable will help you achieve better results next term.",
          ];

  const selectionKey = `${studentKey}-${Math.round(avg * 10)}-${rankNumber}-${subjectList.join("|")}`;
  const selectionIndex =
    [...selectionKey].reduce(
      (total, character) => total + character.charCodeAt(0),
      0,
    ) % comments.length;
  const opening = comments[selectionIndex];

  const formatSubjectList = (subjects) => {
    if (subjects.length === 1) return subjects[0];
    if (subjects.length === 2) return `${subjects[0]} and ${subjects[1]}`;
    return `${subjects.slice(0, -1).join(", ")} and ${subjects[subjects.length - 1]}`;
  };

  let topThreeNote = "";
  if (Number.isFinite(rankNumber) && rankNumber > 0 && rankNumber <= 3) {
    topThreeNote =
      rankNumber === 1
        ? " Congratulations on being the top of the class."
        : " Congratulations on being one of the top three students in the class.";
  }

  const subjectReminder = subjectList.length
    ? ` You need to work harder on ${formatSubjectList(subjectList)} so that your performance improves in those areas next term.`
    : " Keep working consistently and keep your focus on your studies.";

  const name = String(studentName || "").trim();
  const personalizedOpening = name
    ? `${name}, ${opening[0].toLowerCase()}${opening.slice(1)}`
    : opening;
  const normalizedClass = String(className).replace(/\s+/g, "").toUpperCase();
  const isFirstTerm = /^first\s+term$/i.test(String(termName).trim());
  let welcome = "";
  if (isFirstTerm && /^JSS1[A-Z]?$/.test(normalizedClass)) {
    welcome = `${name ? `${name}, ` : ""}welcome to secondary school! You are beginning an exciting new chapter, and your curiosity, courage, and effort can help you thrive. Remember why you are here: to learn, build strong character, and prepare for a bright future. Take your lessons seriously, ask questions, and work hard every day.`;
  } else if (isFirstTerm && /^SSS1[A-Z]?$/.test(normalizedClass)) {
    welcome = `${name ? `${name}, ` : ""}welcome to SSS1 and the next lap of your secondary-school journey. You have built a foundation in junior secondary; now strengthen it with discipline, focus, and consistent effort. This stage is an important step toward your future studies and university goals, so take every lesson seriously and make the most of each opportunity.`;
  }
  const mainRemark = welcome ? `${opening}${topThreeNote}${subjectReminder}` : `${personalizedOpening}${topThreeNote}${subjectReminder}`;
  return `${welcome ? `${welcome} ` : ""}${mainRemark}`.trim();
};

const buildSessionPerformance = (rows) => {
  const groupedSessions = new Map();

  (rows || []).forEach((row) => {
    const sessionId =
      row.session_id ?? row.session ?? row.session_name ?? "unknown";
    const sessionName = row.session_name || row.session || "Unknown Session";
    const scoreClassName = String(row.score_class_name || "").trim() || null;
    const className = scoreClassName || row.class_name || row.class || "N/A";

    if (!groupedSessions.has(sessionId)) {
      groupedSessions.set(sessionId, {
        session_id: sessionId,
        session_name: sessionName,
        class_name: className,
        hasScoreClassName: Boolean(scoreClassName),
        terms: new Map(),
        subjects: new Set(),
      });
    }

    const sessionEntry = groupedSessions.get(sessionId);
    if (!sessionEntry.hasScoreClassName && scoreClassName) {
      sessionEntry.class_name = scoreClassName;
      sessionEntry.hasScoreClassName = true;
    }
    if (row.subject_name) sessionEntry.subjects.add(row.subject_name);
    const termKey =
      row.term_id ?? `${row.term_name || "Term"}-${row.term_number || 0}`;

    if (!sessionEntry.terms.has(termKey)) {
      sessionEntry.terms.set(termKey, {
        term_id: row.term_id,
        term_name: row.term_name || "Term",
        term_number: row.term_number || 1,
        rows: [],
      });
    }

    const termEntry = sessionEntry.terms.get(termKey);
    termEntry.rows.push(row);
  });

  return Array.from(groupedSessions.values())
    .map((sessionEntry) => {
      let cumulativeQualityPoints = 0;
      let cumulativeUnits = 0;

      const terms = Array.from(sessionEntry.terms.values())
        .sort(
          (left, right) =>
            Number(left.term_number || 0) - Number(right.term_number || 0),
        )
        .map((termEntry) => {
          const stats = calculateGpa(termEntry.rows);
          const qualityPoints = Number(stats.qualityPoints || 0);
          const units = Number(stats.units || 0);
          cumulativeQualityPoints += qualityPoints;
          cumulativeUnits += units;
          const runningCgpa = cumulativeUnits
            ? cumulativeQualityPoints / cumulativeUnits
            : null;

          return {
            term_id: termEntry.term_id,
            term_name: termEntry.term_name,
            term_number: termEntry.term_number,
            gpa: stats.value == null ? null : Number(stats.value).toFixed(2),
            cgpa: runningCgpa == null ? null : Number(runningCgpa).toFixed(2),
          };
        });

      return {
        session_id: sessionEntry.session_id,
        session_name: sessionEntry.session_name,
        class_name: sessionEntry.class_name,
        subjects: Array.from(sessionEntry.subjects).sort((left, right) =>
          String(left).localeCompare(String(right)),
        ),
        terms,
        cgpa: cumulativeUnits
          ? Number(cumulativeQualityPoints / cumulativeUnits).toFixed(2)
          : null,
      };
    })
    .sort(
      (left, right) =>
        Number(left.session_id || 0) - Number(right.session_id || 0),
    );
};

const termOrder = (termName) => {
  const name = String(termName || "").toLowerCase();
  if (name.includes("first")) return 1;
  if (name.includes("second")) return 2;
  if (name.includes("third")) return 3;
  return 99;
};

const buildAuditMetrics = (rows) => {
  const terms = new Map();
  const subjects = new Map();

  (rows || []).forEach((row) => {
    if (row.score_id == null && row.total_score == null) return;
    const score = Number(row.total_score || 0);
    const termKey = `${row.session_id}-${row.term_id}`;
    const termEntry = terms.get(termKey) || {
      sessionName: row.session || row.session_name || "Session",
      termName: row.term_name || "Term",
      termNumber: row.term_number || 1,
      total: 0,
      count: 0,
    };
    termEntry.total += score;
    termEntry.count += 1;
    terms.set(termKey, termEntry);

    const subjectKey = row.subject_id || row.subject_name;
    const subjectEntry = subjects.get(subjectKey) || {
      name: row.subject_name || "Subject",
      total: 0,
      count: 0,
    };
    subjectEntry.total += score;
    subjectEntry.count += 1;
    subjects.set(subjectKey, subjectEntry);
  });

  const termTrend = Array.from(terms.values())
    .sort(
      (left, right) =>
        String(left.sessionName).localeCompare(String(right.sessionName)) ||
        Number(left.termNumber) - Number(right.termNumber),
    )
    .map((entry) => ({
      label: `${entry.sessionName} ${entry.termName}`,
      average: entry.count ? Number((entry.total / entry.count).toFixed(1)) : 0,
    }));
  const subjectPerformance = Array.from(subjects.values())
    .map((entry) => ({
      name: entry.name,
      average: entry.count ? Number((entry.total / entry.count).toFixed(1)) : 0,
    }))
    .sort((left, right) => right.average - left.average);

  return {
    termTrend,
    subjectPerformance,
    highestSubject: subjectPerformance[0] || null,
    lowestSubject: subjectPerformance[subjectPerformance.length - 1] || null,
  };
};

const loginStudentSession = (req, res, admissionNo) => {
  req.session.regenerate((sessionError) => {
    if (sessionError) {
      console.error("Could not renew the student session.");
      return res.status(500).render("student/login", {
        error: "Unable to start your session. Please try again.",
        success: null,
      });
    }
    req.session.student = {
      admission_no: admissionNo,
    };
    req.session.save((saveError) => {
      if (saveError) {
        console.error("Could not save the authenticated student session.");
        return res.status(500).render("student/login", {
          error: "Unable to start your session. Please try again.",
          success: null,
        });
      }
      res.redirect("/portal");
    });
  });
};

const verifyDatabaseStudent = (admissionNo, password, callback) => {
  db.get(
    `SELECT admission_no, surname, password_hash FROM students WHERE admission_no = ?`,
    [admissionNo],
    (err, student) => {
      if (err || !student) return callback(null, false);

      const entered = String(password || "").trim().toLowerCase();

      // 1. If password_hash exists (e.g. from password reset)
      if (student.password_hash) {
        return bcrypt.compare(password, student.password_hash, (bcryptErr, matches) => {
          if (matches) return callback(null, student);
          try {
            const expected = initialStudentPassword(student.admission_no, student.surname).toLowerCase();
            if (entered === expected) return callback(null, student);
          } catch (e) {}
          return callback(null, false);
        });
      }

      // 2. Default password: surname + last three digits of admission number
      try {
        const expected = initialStudentPassword(student.admission_no, student.surname).toLowerCase();
        if (entered === expected) return callback(null, student);
      } catch (e) {}

      // 3. Fallback: surname alone
      if (String(student.surname || "").trim().toLowerCase() === entered) {
        return callback(null, student);
      }

      return callback(null, false);
    },
  );
};

router.get("/login", (req, res) => renderLogin(res));

router.post("/login", (req, res) => {
  const admissionNo = String(req.body.admission_no || "").trim();
  const password = String(req.body.password || req.body.surname || "").trim();
  if (!admissionNo || !password) {
    return renderLogin(res, "Enter your admission number and password.");
  }

  // Attempt Supabase Auth first
  signInStudent(admissionNo, password)
    .then((user) => {
      loginStudentSession(req, res, user.app_metadata.admission_no);
    })
    .catch((error) => {
      // Fallback: Check database credentials directly (surname + last three admission digits)
      verifyDatabaseStudent(admissionNo, password, (dbErr, student) => {
        if (student) {
          return loginStudentSession(req, res, student.admission_no);
        }

        if (
          error.status === 400 ||
          error.status === 401 ||
          error instanceof InvalidStudentCredentialsError ||
          (error && error.message && error.message.includes("at least three digits"))
        ) {
          return renderLogin(res, "Invalid admission number or password.");
        }

        const errorName = error.name || "unknown";
        const errorStatus = error.status || "unknown";
        const errorCode = error.code || "unknown";
        const errorMessage =
          error instanceof Error
            ? error.message.replace(/https?:\/\/\S+/gi, "[url]").slice(0, 200)
            : "unknown";
        console.error(
          `Supabase student sign-in fallback failed: name=${errorName} status=${errorStatus} code=${errorCode} message=${errorMessage}`,
        );
        return renderLogin(res, "Invalid admission number or password.");
      });
    });
});

router.get("/forgot-password", (req, res) =>
  res.render("student/forgot-password"),
);

router.get("/logout", (req, res) => {
  delete req.session.student;
  res.redirect("/login");
});

router.get("/audit", requireStudent, (req, res) => {
  studentFor(req, (studentErr, student) => {
    if (studentErr || !student) return res.redirect("/logout");
    const displayStudentPromise = resolveStudentPassport(student);
    db.all(
        `SELECT a.session_id, a.session_name AS session, e.class_name AS class,
              sc.class_name AS score_class_name,
              t.term_id, t.term_name, t.term_number,
              ss.subject_id, sub.subject_name, sub.unit_weight,
              sc.score_id, sc.total_score
       FROM academic_sessions a
       JOIN academic_session_enrollments e ON e.session_id = a.session_id
       LEFT JOIN academic_terms t ON t.session_id = a.session_id
       LEFT JOIN student_subject_selections ss
         ON ss.admission_no = e.admission_no
        AND (ss.session_id = e.session_id OR ss.session_id IS NULL)
       LEFT JOIN subjects sub ON sub.subject_id = ss.subject_id
       LEFT JOIN student_scores sc
         ON sc.admission_no = e.admission_no
        AND sc.session_id = e.session_id
        AND sc.term_id = t.term_id
        AND sc.subject_id = ss.subject_id
       WHERE e.admission_no = ? AND a.is_archived = 0
       ORDER BY a.session_id ASC, t.term_number ASC, sub.subject_name ASC`,
      [student.admission_no],
      (auditErr, sessionRows) => {
        const detailedRows = auditErr ? [] : sessionRows || [];

        db.all(
          `SELECT a.session_name AS session,
                  COALESCE(NULLIF(MAX(TRIM(sc.class_name)), ''), e.class_name) AS class,
                  COUNT(DISTINCT ss.subject_id) AS totalSubjects,
                  COUNT(DISTINCT CASE WHEN sc.total_score >= 50 THEN ss.subject_id END) AS totalPassed,
                  COALESCE(AVG(sc.total_score), 0) AS average
           FROM academic_sessions a
           JOIN academic_session_enrollments e ON e.session_id = a.session_id
           LEFT JOIN student_subject_selections ss
             ON ss.admission_no = e.admission_no
            AND (ss.session_id = e.session_id OR ss.session_id IS NULL)
           LEFT JOIN student_scores sc
             ON sc.admission_no = e.admission_no
            AND sc.session_id = e.session_id
            AND sc.subject_id = ss.subject_id
           WHERE e.admission_no = ? AND a.is_archived = 0
           GROUP BY a.session_id, a.session_name, e.admission_no, e.class_name
           ORDER BY a.session_id ASC`,
          [student.admission_no],
          (summaryErr, auditData) => {
            displayStudentPromise.then((displayStudent) =>
              res.render("student/audit", {
                student: legacyStudent(displayStudent),
                auditData: summaryErr ? [] : auditData || [],
                sessionSummaries: buildSessionPerformance(detailedRows),
                auditMetrics: buildAuditMetrics(detailedRows),
              }),
            );
          },
        );
      },
    );
  });
});

router.get("/portal", requireStudent, (req, res) => {
  studentFor(req, (studentErr, student) => {
    if (studentErr) {
      console.error("Could not load student portal profile:", studentErr.message);
      return res.status(500).send("Unable to load your student profile right now.");
    }
    if (!student) return res.redirect("/logout");
    const displayStudentPromise = resolveStudentPassport(student);
    db.all(
      `SELECT a.session_id, a.session_name,
              COALESCE(NULLIF(MAX(TRIM(sc.class_name)), ''), e.class_name) AS class_name,
              GROUP_CONCAT(DISTINCT t.term_id || '|' || t.term_name) AS term_list
       FROM academic_sessions a
       JOIN academic_session_enrollments e ON e.session_id = a.session_id
       JOIN student_scores sc ON sc.admission_no = e.admission_no AND sc.session_id = a.session_id
       JOIN academic_terms t ON t.term_id = sc.term_id AND t.session_id = a.session_id
       WHERE e.admission_no = ? AND a.is_archived = 0
       GROUP BY a.session_id, a.session_name, e.admission_no, e.class_name
       ORDER BY a.session_id ASC`,
      [student.admission_no],
      (err, sessions) => {
        if (err) {
          console.error("Could not load student portal results:", err.message);
          return res
            .status(500)
            .send("Unable to load your results right now. Please try again.");
        }
        const normalizedSessions = (sessions || []).map((session) => ({
          ...session,
          terms: (session.term_list || "")
            .split(",")
            .filter(Boolean)
            .map((term) => {
              const separator = term.indexOf("|");
              return {
                term_id: term.slice(0, separator),
                term_name: term.slice(separator + 1),
              };
            }),
        }));
        displayStudentPromise.then((displayStudent) =>
          res.render("student/portal", {
            student: legacyStudent(displayStudent),
            sessions: normalizedSessions,
          }),
        );
      },
    );
  });
});

router.get("/profile", requireStudent, (req, res) => {
  studentFor(req, (studentErr, student) => {
    if (studentErr || !student) return res.redirect("/logout");
    const displayStudentPromise = resolveStudentPassport(student);
    db.all(
      `SELECT a.session_id, a.session_name, e.class_name,
              sc.class_name AS score_class_name,
              t.term_id, t.term_name, t.term_number,
              ss.subject_id, sub.subject_name, sub.unit_weight,
              sc.score_id, sc.total_score
       FROM academic_sessions a
       JOIN academic_session_enrollments e ON e.session_id = a.session_id
       LEFT JOIN academic_terms t ON t.session_id = a.session_id
       LEFT JOIN student_subject_selections ss
         ON ss.admission_no = e.admission_no
        AND (ss.session_id = e.session_id OR ss.session_id IS NULL)
       LEFT JOIN subjects sub ON sub.subject_id = ss.subject_id
       LEFT JOIN student_scores sc
         ON sc.admission_no = e.admission_no
        AND sc.session_id = e.session_id
        AND sc.term_id = t.term_id
        AND sc.subject_id = ss.subject_id
       WHERE e.admission_no = ? AND a.is_archived = 0
       ORDER BY a.session_id ASC, t.term_number ASC, sub.subject_name ASC`,
      [student.admission_no],
      (err, sessionRows) => {
        if (err) {
          console.error(
            "Could not load student profile academic results:",
            err.message,
          );
          return res
            .status(500)
            .send("Unable to load your academic profile right now.");
        }
        const sessionSummaries = buildSessionPerformance(
          sessionRows || [],
        );
        db.all(
          `SELECT s.session_name, t.term_id, t.term_name, t.term_number,
                  ar.attendance_date, ar.status
           FROM academic_sessions s
           JOIN academic_terms t ON t.session_id = s.session_id
           LEFT JOIN attendance_records ar
             ON ar.term_id = t.term_id
            AND ar.admission_no = ?
            AND ar.status IN ('P', 'A')
           WHERE EXISTS (
               SELECT 1
               FROM attendance_records opened
               WHERE opened.term_id = t.term_id
             )
           ORDER BY s.session_id ASC, t.term_number ASC, ar.attendance_date ASC`,
          [student.admission_no],
          (attendanceErr, attendanceRows) => {
            if (attendanceErr) {
              console.error(
                "Could not load student attendance summary:",
                attendanceErr.message,
              );
              return res.status(500).send("Unable to load attendance summary");
            }

            const attendanceSummaries = buildAttendanceSummaries(
              attendanceRows,
            );
            displayStudentPromise.then((displayStudent) => {
              res.render("student/profile", {
                student: displayStudent,
                sessionSummaries,
                sessions: sessionSummaries,
                attendanceSummaries,
              });
            });
          },
        );
      },
    );
  });
});

router.get("/profile/contact-details", requireStudent, (req, res) => {
  res.set("Cache-Control", "private, no-store");
  res.set("Vary", "Cookie");
  studentFor(req, (studentErr, student) => {
    if (studentErr || !student) {
      if (studentErr) {
        console.error(
          "Could not load authenticated student contact details:",
          studentErr.message,
        );
        return res.status(500).json({ error: "Unable to load contact details." });
      }
      return res.status(404).json({ error: "Student record not found." });
    }

    res.json({
      phone_number: student.phone_number || "Not recorded",
      email: student.email || "Not recorded",
      address: student.address || "Not recorded",
    });
  });
});

router.get("/view-result/:sessionId/:termId", requireStudent, (req, res) => {
  const { sessionId, termId } = req.params;
  studentFor(req, (studentErr, student) => {
    if (studentErr || !student) return res.redirect("/logout");
    const displayStudentPromise = resolveStudentPassport(student);
    db.get(
      `SELECT a.*, e.class_name
       FROM academic_sessions a
       JOIN academic_session_enrollments e ON e.session_id = a.session_id
       WHERE a.session_id = ? AND e.admission_no = ? AND a.is_archived = 0`,
      [sessionId, student.admission_no],
      (enrollmentErr, enrollment) => {
        db.get(
          `SELECT * FROM academic_terms WHERE term_id = ? AND session_id = ?`,
          [termId, sessionId],
          (termErr, term) => {
            if (enrollmentErr || termErr || !enrollment || !term)
              return res.status(404).send("Result not found");
            db.all(
              `SELECT sub.subject_id, sub.subject_name, sub.unit_weight, sc.score_id,
                      sc.class_name AS score_class_name,
                      COALESCE(sc.ca_score, 0) AS ca_score,
                      COALESCE(sc.mcq_score, 0) AS mcq_score,
                      COALESCE(sc.theory_score, 0) AS theory_score,
                      COALESCE(sc.total_score, 0) AS total_score
               FROM subjects sub
               LEFT JOIN student_scores sc
                 ON sc.subject_id = sub.subject_id
                AND sc.admission_no = ? AND sc.session_id = ? AND sc.term_id = ?
               WHERE EXISTS (
                 SELECT 1 FROM student_subject_selections ss
                 WHERE ss.admission_no = ? AND ss.subject_id = sub.subject_id
                   AND (ss.session_id = ? OR ss.session_id IS NULL)
               )
               ORDER BY sub.subject_name ASC`,
              [
                student.admission_no,
                sessionId,
                termId,
                student.admission_no,
                sessionId,
              ],
              (scoresErr, scores) => {
                const resultClassName =
                  (scores || []).find(
                    (score) =>
                      score.score_id != null && score.score_class_name,
                  )?.score_class_name || enrollment.class_name;
                db.all(
                  `SELECT e.admission_no, e.class_name, ss.subject_id,
                          COALESCE(sc.total_score, 0) AS total_score
                   FROM academic_session_enrollments e
                   JOIN student_subject_selections ss
                     ON ss.admission_no = e.admission_no
                    AND (ss.session_id = e.session_id OR ss.session_id IS NULL)
                   LEFT JOIN student_scores sc
                     ON sc.admission_no = e.admission_no
                    AND sc.session_id = e.session_id
                    AND sc.term_id = ?
                    AND sc.subject_id = ss.subject_id
                   WHERE e.session_id = ?
                     AND e.enrollment_status = 'Enrolled'
                     AND COALESCE(
                       NULLIF((
                         SELECT TRIM(class_score.class_name)
                         FROM student_scores class_score
                         WHERE class_score.admission_no = e.admission_no
                           AND class_score.session_id = e.session_id
                           AND class_score.term_id = ?
                           AND NULLIF(TRIM(class_score.class_name), '') IS NOT NULL
                         ORDER BY class_score.score_id
                         LIMIT 1
                       ), ''),
                       e.class_name
                     ) = ?`,
                  [termId, sessionId, termId, resultClassName],
                  (rankingErr, rankingRows) => {
                    const isSenior = /^SSS?/i.test(resultClassName || "");
                    const classRows = rankingErr ? [] : rankingRows || [];
                    const studentTotals = new Map();

                    classRows.forEach((row) => {
                      const totalScore = Number(row.total_score || 0);
                      if (!studentTotals.has(row.admission_no)) {
                        studentTotals.set(row.admission_no, {
                          total: 0,
                          subjects: 0,
                          gradePoints: 0,
                        });
                      }
                      const studentTotal = studentTotals.get(row.admission_no);
                      studentTotal.total += totalScore;
                      studentTotal.subjects += 1;
                      studentTotal.gradePoints += gradePoints(
                        totalScore,
                        isSenior,
                      );
                    });

                    const rankBySubject = buildSubjectRanks(classRows);

                    const classRanking = Array.from(
                      studentTotals.entries(),
                    ).sort((left, right) => {
                      const leftData = left[1];
                      const rightData = right[1];
                      const leftAverage = leftData.subjects
                        ? leftData.total / leftData.subjects
                        : 0;
                      const rightAverage = rightData.subjects
                        ? rightData.total / rightData.subjects
                        : 0;
                      return (
                        rightAverage - leftAverage ||
                        rightData.gradePoints - leftData.gradePoints ||
                        rightData.total - leftData.total ||
                        left[0].localeCompare(right[0])
                      );
                    });
                    const positionByStudent = new Map();
                    classRanking.forEach((entry, index) => {
                      const previous = classRanking[index - 1];
                      const data = entry[1];
                      const previousData = previous && previous[1];
                      const average = data.subjects
                        ? data.total / data.subjects
                        : 0;
                      const previousAverage =
                        previousData && previousData.subjects
                          ? previousData.total / previousData.subjects
                          : null;
                      const sameResult =
                        previousData &&
                        average === previousAverage &&
                        data.gradePoints === previousData.gradePoints &&
                        data.total === previousData.total;
                      positionByStudent.set(
                        entry[0],
                        sameResult
                          ? positionByStudent.get(previous[0])
                          : index + 1,
                      );
                    });

                    const reportScores = (scoresErr ? [] : scores || []).map(
                      (score) => ({
                        ...score,
                        subject: score.subject_name,
                        exam_score:
                          Number(score.mcq_score || 0) +
                          Number(score.theory_score || 0),
                        rank: (() => {
                          const rank = getSubjectRank(
                            rankBySubject,
                            score.subject_id,
                            student.admission_no,
                          );
                          return rank === undefined ? "-" : ordinal(rank);
                        })(),
                      }),
                    );
                    const grandTotal = reportScores.reduce(
                      (total, score) => total + Number(score.total_score || 0),
                      0,
                    );
                    const totalSubjects = reportScores.length;
                    const maxObtainable = totalSubjects * 100;
                    const currentAvg = maxObtainable
                      ? ((grandTotal / maxObtainable) * 100).toFixed(1)
                      : "0.0";
                    db.all(
                      `SELECT t.term_id, t.term_name, t.term_number, sub.unit_weight, sc.score_id,
                              sc.total_score
                       FROM academic_terms t
                       JOIN student_subject_selections ss
                         ON ss.admission_no = ?
                        AND (ss.session_id = ? OR ss.session_id IS NULL)
                       JOIN subjects sub ON sub.subject_id = ss.subject_id
                       LEFT JOIN student_scores sc
                         ON sc.admission_no = ?
                        AND sc.session_id = ?
                        AND sc.term_id = t.term_id
                        AND sc.subject_id = ss.subject_id
                       WHERE t.session_id = ?
                       ORDER BY t.term_id ASC`,
                      [
                        student.admission_no,
                        sessionId,
                        student.admission_no,
                        sessionId,
                        sessionId,
                      ],
                      (historyErr, historyRows) => {
                        const currentTermOrder = termOrder(term.term_name);
                        const historyByTerm = new Map();
                        (historyErr ? [] : historyRows || []).forEach((row) => {
                          if (!historyByTerm.has(row.term_id))
                            historyByTerm.set(row.term_id, []);
                          historyByTerm.get(row.term_id).push(row);
                        });
                        const termGpas = Array.from(historyByTerm.entries())
                          .map(([termIdValue, rows]) => ({
                            termId: termIdValue,
                            termName: rows[0].term_name,
                            stats: calculateGpa(rows),
                          }))
                          .filter((entry) => entry.stats.units > 0)
                          .filter(
                            (entry) =>
                              termOrder(entry.termName) <= currentTermOrder,
                          )
                          .sort(
                            (left, right) =>
                              termOrder(left.termName) -
                              termOrder(right.termName),
                          );

                        const termAverageEntries = Array.from(
                          historyByTerm.entries(),
                        )
                          .map(([termIdValue, rows]) => ({
                            termId: termIdValue,
                            termName: rows[0].term_name,
                            average: calculateTermAveragePercent(rows),
                          }))
                          .filter(
                            (entry) =>
                              entry.average !== null &&
                              termOrder(entry.termName) <= currentTermOrder,
                          )
                          .sort(
                            (left, right) =>
                              termOrder(left.termName) -
                              termOrder(right.termName),
                          );

                        const currentGpa = calculateGpa(
                          scoresErr ? [] : scores || [],
                        );
                        const cumulativeStats = termGpas.reduce(
                          (result, entry) => ({
                            qualityPoints:
                              result.qualityPoints + entry.stats.qualityPoints,
                            units: result.units + entry.stats.units,
                          }),
                          { qualityPoints: 0, units: 0 },
                        );
                        const cumulativeGpa = cumulativeStats.units
                          ? cumulativeStats.qualityPoints /
                            cumulativeStats.units
                          : null;
                        const firstTermAverage = termAverageEntries.find(
                          (entry) => termOrder(entry.termName) === 1,
                        );
                        const secondTermAverage = termAverageEntries.find(
                          (entry) => termOrder(entry.termName) === 2,
                        );
                        const cumulativeAverageValue = termAverageEntries.length
                          ? termAverageEntries.reduce(
                              (total, entry) =>
                                total + Number(entry.average || 0),
                              0,
                            ) / termAverageEntries.length
                          : Number(currentAvg);
                        const promotionOutcome = calculatePromotionOutcome(historyRows || []);
                        const promoMsg = String(term.term_name || "")
                          .toLowerCase()
                          .includes("third term") && promotionOutcome.complete
                          ? buildPromotionMessage(
                              resultClassName,
                              promotionOutcome.cumulativeAverage,
                            )
                          : null;
                        const resultStatus = Number(term.term_number) === 3 && !promotionOutcome.complete
                          ? "Pending Review — Third Term scores are incomplete."
                          : null;
                        const classRank = positionByStudent.get(
                          student.admission_no,
                        );
                        const lowScoringSubjects = (reportScores || [])
                          .filter(
                            (score) => Number(score.total_score || 0) <= 50,
                          )
                          .map(
                            (score) =>
                              score.subject_name || score.subject || "Subject",
                          );
                        const finalPrincipalRemark = buildPrincipalRemark(
                          currentAvg,
                          classRank,
                          lowScoringSubjects,
                          student.admission_no,
                          student.middle_name,
                          resultClassName,
                          term.term_name,
                        );
                        getStudentAttendanceSummary(db, termId, student.admission_no)
                          .then((attendance) => {
                            db.get(
                              `SELECT * FROM class_teacher_remarks
                               WHERE admission_no = ? AND session_id = ? AND term_id = ?`,
                              [student.admission_no, sessionId, termId],
                              (remarksErr, remarks) => {
                                displayStudentPromise.then((displayStudent) =>
                                  res.render("student/dashboard", {
                                  student: legacyStudent({
                                  ...displayStudent,
                                  class_name: resultClassName,
                                  department:
                                    enrollment.department || student.department,
                                  }),
                                  session: enrollment.session_name,
                                  term: term.term_name,
                                  scores: reportScores,
                                  grandTotal,
                                  totalSubjects,
                                  currentAvg,
                                  t1Avg: firstTermAverage
                                    ? Number(firstTermAverage.average).toFixed(1)
                                    : "0.0",
                                  t2Avg: secondTermAverage
                                    ? Number(secondTermAverage.average).toFixed(1)
                                    : "0.0",
                                  cumulativeAvg: cumulativeAverageValue.toFixed(1),
                                  gpa: currentGpa.value,
                                  cgpa: cumulativeGpa,
                                  position: positionByStudent.has(
                                    student.admission_no,
                                  )
                                    ? ordinal(
                                        positionByStudent.get(student.admission_no),
                                      )
                                    : "-",
                                  promoMsg,
                                  resultStatus,
                                  finalPrincipalRemark,
                                  extra: {
                                    days_opened: attendance?.days_opened || 0,
                                    days_present:
                                      remarksErr || !remarks
                                        ? ""
                                        : remarks.days_present,
                                    days_absent:
                                      remarksErr || !remarks
                                        ? ""
                                        : remarks.days_absent,
                                    reason: "",
                                    next_term: term.next_term_resumes || "",
                                    teacher_comment:
                                      remarksErr || !remarks
                                        ? ""
                                        : remarks.teacher_comment,
                                    teacher_name:
                                      remarksErr || !remarks
                                        ? ""
                                        : remarks.teacher_name,
                                    conduct_rating:
                                      remarksErr || !remarks
                                        ? 5
                                        : remarks.conduct_rating,
                                    punctuality:
                                      remarksErr || !remarks
                                        ? ""
                                        : remarks.punctuality,
                                    neatness:
                                      remarksErr || !remarks
                                        ? ""
                                        : remarks.neatness,
                                    obedience:
                                      remarksErr || !remarks
                                        ? ""
                                        : remarks.obedience,
                                    honesty:
                                      remarksErr || !remarks
                                        ? ""
                                        : remarks.honesty,
                                    discipline:
                                      remarksErr || !remarks
                                        ? ""
                                        : remarks.discipline,
                                  },
                                  }),
                                );
                              },
                            );
                          })
                          .catch(() =>
                            res.status(500).send("Unable to load attendance summary"),
                          );
                      },
                    );
                  },
                );
              },
            );
          },
        );
      },
    );
  });
});

router.buildSessionPerformance = buildSessionPerformance;
router.buildPrincipalRemark = buildPrincipalRemark;

module.exports = router;
