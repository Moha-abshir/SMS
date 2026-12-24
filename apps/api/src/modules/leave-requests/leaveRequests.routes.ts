import { Router } from 'express';
import { authenticate, authorizePermission } from '../../middleware/auth.js';
import { LeaveRequestsController } from './leaveRequests.controller.js';

const router = Router();

// Allow any authenticated user (including staff currently on approved leave) to read only their own active leave sheet.
router.get('/my-active', authenticate, LeaveRequestsController.getMyActiveLeave);

router.use(authenticate, authorizePermission(['leave:manage', 'staff:manage']));

router.get('/form-data', LeaveRequestsController.getFormData);
router.get('/', LeaveRequestsController.getLeaveRequests);
router.get('/:id/print', LeaveRequestsController.getLeaveSlipPrintData);
router.get('/:id/print-slip', LeaveRequestsController.getLeaveSlipPrintData);
router.post('/', authorizePermission(['leave:manage', 'staff:manage']), LeaveRequestsController.createLeaveRequest);
router.put('/:id/status', authorizePermission(['leave:manage', 'staff:manage']), LeaveRequestsController.updateLeaveStatus);
router.put('/:id/report-back', authorizePermission(['leave:manage', 'staff:manage']), LeaveRequestsController.markReportedBack);

export default router;
