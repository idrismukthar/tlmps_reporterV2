const multer = require("multer");
const path = require("path");

const uploadPassport = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 }, // 100KB Limit
  fileFilter: (req, file, cb) => {
    const filetypes = /jpeg|jpg|png|webp/;
    const extname = filetypes.test(
      path.extname(file.originalname).toLowerCase(),
    );
    const mimetype = filetypes.test(file.mimetype);
    if (mimetype && extname) return cb(null, true);
    cb(
      new Error(
        "Only JPEG, PNG, or WebP images no larger than 100KB are allowed.",
      ),
    );
  },
});

module.exports = uploadPassport;
