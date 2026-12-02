/*
 * LEARNING NOTE: Candidate-only profile endpoints. Router-level middleware protects all profile and resume operations.
 * Interview tip: trace the HTTP method + URL through middleware to the controller.
 */
import express from 'express';
import {
  deleteCandidateResume,
  getCandidateProfile,
  getCandidateResume,
  updateCandidateProfile,
  uploadCandidateResume,
} from '../controllers/profileController';
import { protect } from '../middlewares/authMiddleware';
import { resumeUpload } from '../middlewares/resumeUpload';
import { authorizeRoles } from '../middlewares/roleMiddleware';
import { profileResumeUploadRateLimit, resumeDownloadRateLimit } from '../middlewares/apiRateLimit';

const router = express.Router();

// Apply authentication and candidate-role checks to every route declared below.
router.use(protect, authorizeRoles('candidate'));
router.route('/').get(getCandidateProfile).put(updateCandidateProfile);
router.route('/resume')
  .get(resumeDownloadRateLimit, getCandidateResume)
  .post(profileResumeUploadRateLimit, resumeUpload, uploadCandidateResume)
  .delete(deleteCandidateResume);

export default router;
