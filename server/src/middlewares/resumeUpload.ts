import { Request, Response, NextFunction } from 'express';
import multer from 'multer';

const MAX_CONCURRENT_RESUME_UPLOADS = 4;
let activeResumeUploads = 0;

const parser = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1,
    fields: 8,
    fieldSize: 8 * 1024,
    parts: 10,
  },
  fileFilter: (_req, file, callback) => callback(null, file.mimetype === 'application/pdf'),
});

const releaseSlot = (res: Response): (() => void) => {
  let released = false;
  const release = (): void => {
    if (released) return;
    released = true;
    activeResumeUploads = Math.max(0, activeResumeUploads - 1);
  };
  res.once('finish', release);
  res.once('close', release);
  return release;
};

/**
 * Bounds in-memory multipart work per Node process. The shared account/IP
 * rate limit still applies across instances; this guard protects each instance
 * from bursts that would otherwise buffer many 5 MiB files simultaneously.
 */
export const resumeUpload = (req: Request, res: Response, next: NextFunction): void => {
  if (activeResumeUploads >= MAX_CONCURRENT_RESUME_UPLOADS) {
    res.status(503).json({ message: 'Resume upload capacity is temporarily busy. Please retry shortly.' });
    return;
  }

  activeResumeUploads += 1;
  const release = releaseSlot(res);
  parser.single('resume')(req, res, (error: unknown) => {
    if (error) {
      release();
      if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ message: 'Resume PDF must be 5 MiB or smaller' });
        return;
      }
      if (error instanceof multer.MulterError) {
        res.status(400).json({ message: 'Resume upload contains too many files or form fields' });
        return;
      }
      res.status(400).json({ message: 'Unable to process resume upload' });
      return;
    }
    next();
  });
};
