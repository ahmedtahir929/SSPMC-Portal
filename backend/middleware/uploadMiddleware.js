import multer from "multer";

const storage = multer.memoryStorage();

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

const fileTypeFilter = (req, file, cb) => {
  if (ALLOWED_IMAGE_MIME_TYPES.has(file.mimetype)) {
    cb(null, true);
  } else {
    cb(
      new Error(
        "Invalid asset specification. Only JPEG, PNG, WebP, and GIF images are permitted.",
      ),
      false,
    );
  }
};

export const upload = multer({
  storage,
  fileFilter: fileTypeFilter,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB max
});
