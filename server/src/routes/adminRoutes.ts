/*
 * LEARNING NOTE: Admin-only platform endpoints. Authentication establishes identity; role authorization grants access.
 */
import express from 'express';
import { exportAuditLogs, getAdminOverview, getAuditLogs } from '../controllers/adminController';
import { getAuditOperations } from '../controllers/auditOperationsController';
import { protect } from '../middlewares/authMiddleware';
import { authorizeRoles } from '../middlewares/roleMiddleware';

const router = express.Router();

// Never expose platform-wide metrics to candidates or recruiters.
router.get('/overview', protect, authorizeRoles('admin'), getAdminOverview);
router.get('/audit-logs', protect, authorizeRoles('admin'), getAuditLogs);
router.get('/audit-logs/export', protect, authorizeRoles('admin'), exportAuditLogs);
router.get('/audit-operations', protect, authorizeRoles('admin'), getAuditOperations);

export default router;
