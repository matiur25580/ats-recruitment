/*
 * LEARNING NOTE: Admin-only platform endpoints. Authentication establishes identity; role authorization grants access.
 */
import express from 'express';
import { exportAuditLogs, getAdminOverview, getAuditLogs, getAiProviderObservability } from '../controllers/adminController';
import { getAuditOperations } from '../controllers/auditOperationsController';
import { createAuditCheckpoint, getAuditComplianceReport, verifyAuditCheckpoint } from '../controllers/auditIntegrityController';
import { protect } from '../middlewares/authMiddleware';
import { authorizeRoles } from '../middlewares/roleMiddleware';

const router = express.Router();

// Never expose platform-wide metrics to candidates or recruiters.
router.get('/overview', protect, authorizeRoles('admin'), getAdminOverview);
router.get('/ai-provider-metrics', protect, authorizeRoles('admin'), getAiProviderObservability);
router.get('/audit-logs', protect, authorizeRoles('admin'), getAuditLogs);
router.get('/audit-logs/export', protect, authorizeRoles('admin'), exportAuditLogs);
router.get('/audit-operations', protect, authorizeRoles('admin'), getAuditOperations);
router.post('/audit-checkpoints', protect, authorizeRoles('admin'), createAuditCheckpoint);
router.get('/audit-checkpoints/:checkpointId/verify', protect, authorizeRoles('admin'), verifyAuditCheckpoint);
router.get('/audit-compliance-report', protect, authorizeRoles('admin'), getAuditComplianceReport);

export default router;
