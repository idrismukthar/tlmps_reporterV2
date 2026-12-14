const crypto = require("crypto");
const express = require("express");
const fs = require("fs");
const path = require("path");
const multer = require("multer");
const bcrypt = require("bcryptjs");
const db = require("../config/db");
const nigeriaStates = require("../static/states.json");
const {
  decryptNin,
  encryptNin,
  normalizePhone,
  validStrongPassword,
} = require("../services/staffPrivacy");

const router = express.Router();
const privateUploadDirectory = path.resolve(
  process.env.STAFF_UPLOAD_DIR ||
    path.join(process.env.SESSION_DIR || path.join(__dirname, "../data"), "staff-private-uploads"),
);
fs.mkdirSync(privateUploadDirectory, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) =>
      callback(null, privateUploadDirectory),
    filename: (_req, file, callback) =>
      callback(null, `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 11 },
  fileFilter: (_req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase();
    const imageTypes = {
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".png": "image/png",
      ".webp": "image/webp",
    };
    const certificateTypes = { ...imageTypes, ".pdf": "application/pdf" };
    const allowedTypes =
      file.fieldname === "passport"
        ? imageTypes
        : /^qualification_document_\d+$/.test(file.fieldname)
          ? certificateTypes
          : null;
    if (!allowedTypes || allowedTypes[extension] !== file.mimetype) {
      return callback(new Error("Upload a JPG, PNG, or WebP photo; certificates may also be PDF."));
    }
    callback(null, true);
  },
});

const isLocalStaffDatabase = () => process.env.LOCAL_ONLY === "true";
const localOnly = (_req, res, next) => {
  if (isLocalStaffDatabase()) return next();
  res
    .status(503)
    .send("Staff sign-in is local-only. Start the app with npm run start:local.");
};

const getRow = (query, params = []) =>
  new Promise((resolve, reject) => {
    db.get(query, params, (error, row) =>
      error ? reject(error) : resolve(row || null),
    );
  });

const allRows = (query, params = []) =>
  new Promise((resolve, reject) => {
    db.all(query, params, (error, rows) =>
      error ? reject(error) : resolve(rows || []),
    );
  });

const run = (query, params = []) =>
  new Promise((resolve, reject) => {
    db.run(query, params, function (error) {
      if (error) return reject(error);
      resolve({ changes: this.changes, lastID: this.lastID });
    });
  });

const getCsrfToken = (req) => {
  if (!req.session.staffCsrfToken) {
    req.session.staffCsrfToken = crypto.randomBytes(32).toString("hex");
  }
  return req.session.staffCsrfToken;
};

const validCsrfToken = (req) => {
  const expected = req.session.staffCsrfToken;
  const supplied = String(req.body.csrf_token || "");
  if (!expected || expected.length !== supplied.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(supplied));
};

const renderLogin = (req, res, error = null, values = {}) => {
  req.session.staffCsrfToken = crypto.randomBytes(32).toString("hex");
  res.status(error ? 400 : 200).render("staff/login", {
    error,
    csrfToken: req.session.staffCsrfToken,
    ...values,
  });
};

const regenerateStaffSession = (req, staffId, callback) => {
  req.session.regenerate((error) => {
    if (error) return callback(error);
    req.session.staffId = staffId;
    callback(null);
  });
};

const requireStaff = (req, res, next) => {
  if (req.session && req.session.staffId) return next();
  res.redirect("/staff/login");
};

const validDate = (value, { allowFuture = false } = {}) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    return false;
  }
  return allowFuture || date <= new Date();
};

const validQualifications = (value) => {
  if (value === undefined) return [];
  const entries = Array.isArray(value) ? value : [value];
  if (entries.length > 10) throw new Error("Add no more than 10 qualifications at once.");
  const currentYear = new Date().getFullYear();
  return entries
    .map((entry) => ({
      qualification: String(entry.qualification || "").trim(),
      course: String(entry.course || "").trim(),
      institution: String(entry.institution || "").trim(),
      start_month: Number(entry.start_month),
      start_year: Number(entry.start_year),
      end_month: Number(entry.end_month),
      end_year: Number(entry.end_year),
      grade: String(entry.grade || "").trim(),
    }))
    .filter((entry) =>
      entry.qualification ||
      entry.course ||
      entry.institution ||
      entry.start_year ||
      entry.end_year ||
      entry.grade,
    )
    .map((entry) => {
      const validMonths =
        Number.isInteger(entry.start_month) &&
        entry.start_month >= 1 &&
        entry.start_month <= 12 &&
        Number.isInteger(entry.end_month) &&
        entry.end_month >= 1 &&
        entry.end_month <= 12;
      const validYears =
        Number.isInteger(entry.start_year) &&
        entry.start_year >= 1900 &&
        entry.start_year <= currentYear + 5 &&
        Number.isInteger(entry.end_year) &&
        entry.end_year >= entry.start_year &&
        entry.end_year <= currentYear + 5;
      if (
        !entry.qualification ||
        !entry.course ||
        !entry.institution ||
        !validMonths ||
        !validYears ||
        (entry.end_year === entry.start_year &&
          entry.end_month < entry.start_month)
      ) {
        throw new Error("Complete the qualification, course, institution, and valid start and finish dates.");
      }
      return entry;
    });
};

const cleanupFiles = (files = []) => {
  files.forEach((file) => {
    if (file && file.path) fs.unlink(file.path, (error) => {
      if (error && error.code !== "ENOENT") {
        console.error("Could not remove an unused staff upload:", error.message);
      }
    });
  });
};

const profileError = async (req, res, message, files = [], submittedStaff = null) => {
  cleanupFiles(files);
  try {
    const [staff, qualifications] = await Promise.all([
      getRow(`SELECT * FROM staff_members WHERE staff_id = ?`, [req.session.staffId]),
      allRows(
        `SELECT * FROM staff_qualifications
         WHERE staff_id = ? ORDER BY qualification_id`,
        [req.session.staffId],
      ),
    ]);
    if (!staff) return res.status(404).send("Staff profile not found.");
    staff.nin = submittedStaff
      ? submittedStaff.nin
      : decryptNin(staff.nin_encrypted);
    res.status(400).render("staff/profile", {
      staff: { ...staff, ...submittedStaff },
      qualifications,
      states: nigeriaStates,
      csrfToken: getCsrfToken(req),
      success: false,
      error: message,
    });
  } catch (error) {
    console.error("Unable to reload the staff profile after validation:", error.message);
    res.status(500).send("Unable to reload the staff profile.");
  }
};

const saveProfileTransaction = (staffId, staff, qualifications, files, passportFile) =>
  new Promise((resolve, reject) => {
    db.run("BEGIN IMMEDIATE", (beginError) => {
      if (beginError) return reject(beginError);
      const rollback = (error) => {
        db.run("ROLLBACK", (rollbackError) => {
          if (rollbackError) {
            console.error("Could not roll back staff profile save:", rollbackError.message);
          }
          reject(error);
        });
      };

      db.get(
        `SELECT staff_id, staff_code, passport_filename
         FROM staff_members WHERE staff_id = ?`,
        [staffId],
        (lookupError, existing) => {
          if (lookupError) return rollback(lookupError);
          if (!existing) return rollback(new Error("Staff profile not found."));
          const continueSave = (staffCode) => db.run(
            `UPDATE staff_members SET
               date_of_birth = ?, gender = ?, nin_encrypted = ?, address = ?,
               state_of_origin = ?, lga = ?, nationality = ?, marital_status = ?,
               job_title = ?, department = ?, employment_start_date = ?,
               next_of_kin_name = ?, next_of_kin_phone = ?, next_of_kin_address = ?,
               passport_filename = ?, staff_code = ?, profile_updated_at = CURRENT_TIMESTAMP
             WHERE staff_id = ?`,
            [
              staff.date_of_birth || null,
              staff.gender || null,
              staff.nin_encrypted,
              staff.address || null,
              staff.state_of_origin || null,
              staff.lga || null,
              staff.nationality || null,
              staff.marital_status || null,
              staff.job_title || null,
              staff.department || null,
              staff.employment_start_date,
              staff.next_of_kin_name || null,
              staff.next_of_kin_phone || null,
              staff.next_of_kin_address || null,
              passportFile ? passportFile.filename : existing.passport_filename,
              staffCode,
              staffId,
            ],
            (updateError) => {
              if (updateError) return rollback(updateError);
              let index = 0;
              const insertNext = () => {
                if (index >= qualifications.length) {
                  return db.run("COMMIT", (commitError) => {
                    if (commitError) return rollback(commitError);
                    resolve({
                      staffCode,
                      oldPassport: passportFile ? existing.passport_filename : null,
                    });
                  });
                }
                const qualification = qualifications[index];
                const certificate = files.find(
                  (file) => file.fieldname === `qualification_document_${index}`,
                );
                db.run(
                  `INSERT INTO staff_qualifications
                    (staff_id, qualification, course, institution, start_month,
                     start_year, end_month, end_year, grade, certificate_filename)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                  [
                    staffId,
                    qualification.qualification,
                    qualification.course,
                    qualification.institution,
                    qualification.start_month,
                    qualification.start_year,
                    qualification.end_month,
                    qualification.end_year,
                    qualification.grade || null,
                    certificate ? certificate.filename : null,
                  ],
                  (insertError) => {
                    if (insertError) return rollback(insertError);
                    index += 1;
                    insertNext();
                  },
                );
              };
              insertNext();
            },
          );
          if (existing.staff_code) return continueSave(existing.staff_code);
          db.all(
            `SELECT staff_code FROM staff_members WHERE staff_code IS NOT NULL`,
            [],
            (codesError, rows) => {
              if (codesError) return rollback(codesError);
              const highestNumber = (rows || []).reduce((highest, row) => {
                const match = /^TLMPS\/\d{4}\/(\d+)$/.exec(row.staff_code || "");
                return match ? Math.max(highest, Number(match[1])) : highest;
              }, 0);
              const nextNumber = String(highestNumber + 1).padStart(3, "0");
              continueSave(
                `TLMPS/${staff.employment_start_date.slice(0, 4)}/${nextNumber}`,
              );
            },
          );
        },
      );
    });
  });

router.get("/login", localOnly, (req, res) => {
  if (req.session.staffId) return res.redirect("/staff/profile");
  req.session.staffCsrfToken = crypto.randomBytes(32).toString("hex");
  res.render("staff/login", {
    error: null,
    csrfToken: req.session.staffCsrfToken,
    phoneNumber: "",
    email: "",
  });
});

router.post("/login", localOnly, async (req, res) => {
  if (!validCsrfToken(req)) {
    return res.status(403).send("This sign-in form expired. Reload the page and try again.");
  }
  const phoneNumber = normalizePhone(req.body.phone_number);
  const email = String(req.body.email || "").trim().toLowerCase();
  try {
    const staff = await getRow(
      `SELECT staff_id, phone_number, email, account_setup_approved, password_hash
       FROM staff_members WHERE LOWER(email) = LOWER(?)`,
      [email],
    );
    if (!staff || normalizePhone(staff.phone_number) !== phoneNumber) {
      return renderLogin(req, res, "The phone number and email do not match an existing staff record.", {
        phoneNumber,
        email,
      });
    }
    if (!staff.account_setup_approved) {
      return renderLogin(req, res, "Your account is awaiting in-person approval by the superadmin.", {
        phoneNumber,
        email,
      });
    }
    if (!staff.password_hash) {
      req.session.pendingStaffSetupId = staff.staff_id;
      req.session.staffCsrfToken = crypto.randomBytes(32).toString("hex");
      return res.redirect("/staff/create-password");
    }
    const passwordMatches = await bcrypt.compare(
      String(req.body.password || ""),
      staff.password_hash,
    );
    if (!passwordMatches) {
      return renderLogin(req, res, "The phone number, email, or password is incorrect.", {
        phoneNumber,
        email,
      });
    }
    regenerateStaffSession(req, staff.staff_id, (error) => {
      if (error) {
        console.error("Could not establish the staff session:", error.message);
        return res.status(500).send("Unable to sign in. Please try again.");
      }
      res.redirect("/staff/profile");
    });
  } catch (error) {
    console.error("Local staff sign-in failed:", error.message);
    res.status(500).send("Unable to sign in right now.");
  }
});

router.get("/create-password", localOnly, (req, res) => {
  if (!req.session.pendingStaffSetupId) return res.redirect("/staff/login");
  res.render("staff/create-password", {
    error: null,
    csrfToken: getCsrfToken(req),
  });
});

router.post("/create-password", localOnly, async (req, res) => {
  if (!req.session.pendingStaffSetupId) return res.redirect("/staff/login");
  if (!validCsrfToken(req)) {
    return res.status(403).send("This form expired. Reload the page and try again.");
  }
  const password = String(req.body.password || "");
  if (!validStrongPassword(password)) {
    return res.status(400).render("staff/create-password", {
      error: "Use at least 8 characters, including at least one letter and one number.",
      csrfToken: getCsrfToken(req),
    });
  }
  if (password !== String(req.body.confirm_password || "")) {
    return res.status(400).render("staff/create-password", {
      error: "The passwords do not match.",
      csrfToken: getCsrfToken(req),
    });
  }
  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const result = await run(
      `UPDATE staff_members SET password_hash = ?
       WHERE staff_id = ? AND account_setup_approved = 1 AND password_hash IS NULL`,
      [passwordHash, req.session.pendingStaffSetupId],
    );
    if (!result.changes) {
      delete req.session.pendingStaffSetupId;
      return res.redirect("/staff/login");
    }
    const staffId = req.session.pendingStaffSetupId;
    regenerateStaffSession(req, staffId, (error) => {
      if (error) {
        console.error("Could not establish the new staff session:", error.message);
        return res.status(500).send("Password was saved, but sign-in failed. Please sign in.");
      }
      res.redirect("/staff/profile");
    });
  } catch (error) {
    console.error("Could not set the local staff password:", error.message);
    res.status(500).send("Unable to set your password right now.");
  }
});

router.get("/profile", localOnly, requireStaff, async (req, res) => {
  try {
    const [staff, qualifications] = await Promise.all([
      getRow(`SELECT * FROM staff_members WHERE staff_id = ?`, [req.session.staffId]),
      allRows(
        `SELECT * FROM staff_qualifications
         WHERE staff_id = ? ORDER BY qualification_id`,
        [req.session.staffId],
      ),
    ]);
    if (!staff) return res.status(404).send("Staff profile not found.");
    staff.nin = decryptNin(staff.nin_encrypted);
    req.session.staffCsrfToken = crypto.randomBytes(32).toString("hex");
    res.render("staff/profile", {
      staff,
      qualifications,
      states: nigeriaStates,
      csrfToken: req.session.staffCsrfToken,
      success: req.query.saved === "1",
      error: null,
    });
  } catch (error) {
    console.error("Unable to load the local staff profile:", error.message);
    res.status(500).send("Unable to load your profile.");
  }
});

router.post("/profile", localOnly, requireStaff, (req, res) => {
  upload.any()(req, res, async (uploadError) => {
    const files = req.files || [];
    if (uploadError) {
      console.error("Staff profile upload failed:", uploadError.message);
      return profileError(req, res, uploadError.message, files);
    }
    if (!validCsrfToken(req)) {
      return profileError(req, res, "This form expired. Reload the page and try again.", files);
    }

    const staff = {
      date_of_birth: String(req.body.date_of_birth || "").trim(),
      gender: String(req.body.gender || "").trim(),
      nin: String(req.body.nin || "").trim(),
      address: String(req.body.address || "").trim(),
      state_of_origin: String(req.body.state_of_origin || "").trim(),
      lga: String(req.body.lga || "").trim(),
      nationality: String(req.body.nationality || "").trim(),
      marital_status: String(req.body.marital_status || "").trim(),
      job_title: String(req.body.job_title || "").trim(),
      department: String(req.body.department || "").trim(),
      employment_start_date: String(req.body.employment_start_date || "").trim(),
      next_of_kin_name: String(req.body.next_of_kin_name || "").trim(),
      next_of_kin_phone: normalizePhone(req.body.next_of_kin_phone),
      next_of_kin_address: String(req.body.next_of_kin_address || "").trim(),
    };
    const invalid = (message) =>
      profileError(req, res, message, files, staff);
    const validState = nigeriaStates.find(
      (state) => state.name === staff.state_of_origin,
    );
    if (
      (staff.date_of_birth && !validDate(staff.date_of_birth)) ||
      (staff.nin && !/^\d{11}$/.test(staff.nin)) ||
      !validDate(staff.employment_start_date) ||
      (staff.gender && !["Female", "Male", "Prefer not to say"].includes(staff.gender)) ||
      (staff.marital_status &&
        !["Single", "Married", "Divorced", "Widowed", "Prefer not to say"].includes(staff.marital_status)) ||
      (staff.state_of_origin && (!validState || !validState.lgas.includes(staff.lga))) ||
      (!staff.state_of_origin && staff.lga)
    ) {
      return invalid(
        "Check the date, NIN, personal details, and selected state/LGA. Employment start date is required.",
      );
    }
    if (
      files.some(
        (file) =>
          file.fieldname !== "passport" &&
          !/^qualification_document_\d+$/.test(file.fieldname),
      ) ||
      files.filter((file) => file.fieldname === "passport").length > 1
    ) {
      return invalid("Invalid or duplicate file field.");
    }
    const rawQualifications = req.body.qualifications;
    let qualifications;
    try {
      qualifications = validQualifications(rawQualifications);
      const fileIndexes = files
        .filter((file) => file.fieldname.startsWith("qualification_document_"))
        .map((file) => Number(file.fieldname.slice("qualification_document_".length)));
      if (fileIndexes.some((index) => !qualifications[index])) {
        throw new Error("Attach each certificate to a completed qualification entry.");
      }
    } catch (error) {
      return invalid(error.message);
    }
    staff.nin_encrypted = encryptNin(staff.nin);
    const passportFile = files.find((file) => file.fieldname === "passport");

    try {
      const result = await saveProfileTransaction(
        req.session.staffId,
        staff,
        qualifications,
        files,
        passportFile,
      );
      if (result.oldPassport) {
        const oldPath = path.join(privateUploadDirectory, path.basename(result.oldPassport));
        fs.unlink(oldPath, (error) => {
          if (error && error.code !== "ENOENT") {
            console.error("Could not remove the replaced staff passport image:", error.message);
          }
        });
      }
      res.redirect("/staff/profile?saved=1");
    } catch (error) {
      console.error("Could not save local staff profile:", error.message);
      return invalid("Unable to save your profile. Please try again.");
    }
  });
});

router.get("/files/passport", localOnly, requireStaff, async (req, res) => {
  try {
    const staff = await getRow(
      `SELECT passport_filename FROM staff_members WHERE staff_id = ?`,
      [req.session.staffId],
    );
    if (!staff || !staff.passport_filename) return res.sendStatus(404);
    return res.sendFile(path.join(privateUploadDirectory, path.basename(staff.passport_filename)));
  } catch (error) {
    console.error("Could not load the staff passport image:", error.message);
    res.status(500).send("Unable to load the passport image.");
  }
});

router.get("/files/qualification/:qualificationId", localOnly, requireStaff, async (req, res) => {
  if (!/^\d+$/.test(String(req.params.qualificationId))) {
    return res.sendStatus(404);
  }
  try {
    const qualification = await getRow(
      `SELECT certificate_filename FROM staff_qualifications
       WHERE qualification_id = ? AND staff_id = ?`,
      [req.params.qualificationId, req.session.staffId],
    );
    if (!qualification || !qualification.certificate_filename) return res.sendStatus(404);
    return res.sendFile(
      path.join(privateUploadDirectory, path.basename(qualification.certificate_filename)),
    );
  } catch (error) {
    console.error("Could not load the staff qualification file:", error.message);
    res.status(500).send("Unable to load the qualification file.");
  }
});

router.post("/logout", localOnly, requireStaff, (req, res) => {
  if (!validCsrfToken(req)) {
    return res.status(403).send("This form expired. Reload the page and try again.");
  }
  req.session.destroy((error) => {
    if (error) {
      console.error("Could not sign out the staff member:", error.message);
      return res.status(500).send("Unable to sign out.");
    }
    res.redirect("/staff/login");
  });
});

module.exports = router;
