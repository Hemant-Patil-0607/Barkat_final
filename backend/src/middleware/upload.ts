import multer from 'multer'

/** Shared in-memory upload for Excel imports (10MB cap, single file). */
export const uploadSingle = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
}).single('file')
