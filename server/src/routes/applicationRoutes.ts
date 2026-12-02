/*
 * LEARNING NOTE: Application endpoints: role-protected apply, review, status, and resume access workflows.
 * Interview tip: trace the HTTP method + URL through middleware to the controller.
 */
import express from 'express';
import { 
  applyForJob, 
  getJobApplications, 
  updateApplicationStatus,
  getCandidateApplications,
  getApplicationResume,
  addRecruiterNote
} from '../controllers/applicationController';
import { protect } from '../middlewares/authMiddleware';
import { resumeUpload } from '../middlewares/resumeUpload';
import { authorizeRoles } from '../middlewares/roleMiddleware';
import { applicationNotificationRateLimit, applicationSubmitRateLimit, resumeDownloadRateLimit } from '../middlewares/apiRateLimit';

const router = express.Router();

// ১. ক্যান্ডিডেটের নিজের অ্যাপ্লিকেশন দেখা (এটি অবশ্যই /:jobId এর আগে থাকবে)
router.get('/my-applications', protect, authorizeRoles('candidate'), getCandidateApplications);

router.get('/:appId/resume', protect, authorizeRoles('candidate', 'recruiter'), resumeDownloadRateLimit, getApplicationResume);

// ২. ক্যান্ডিডেটের জবে অ্যাপ্লাই করা
router.post('/:jobId', protect, authorizeRoles('candidate'), applicationSubmitRateLimit, resumeUpload, applyForJob);

// ৩. রিক্রুটারের জবের অ্যাপ্লিকেশনগুলো দেখা
router.get('/:jobId', protect, authorizeRoles('recruiter'), getJobApplications);

// ৪. রিক্রুটারের স্ট্যাটাস আপডেট করা
router.put('/:appId/status', protect, authorizeRoles('recruiter'), applicationNotificationRateLimit, updateApplicationStatus);
router.post('/:appId/notes', protect, authorizeRoles('recruiter'), addRecruiterNote);

export default router;
