import { staffMutationScope } from '../../middleware/staffScope.js';
import { Router } from 'express';
import { InvitationsController } from './invitations.controller.js';
import { StaffController } from './staff.controller.js';
import { PasswordResetController } from '../auth/passwordReset.controller.js';
import { TwoFactorResetController } from '../auth/twoFactorReset.controller.js';
import { EmailChangeController } from '../auth/emailChange.controller.js';
import { authenticate, authorizePermission } from '../../middleware/auth.js';

const router = Router();

// Apply auth middleware to all staff routes
router.use(authenticate);

router.get('/roles', authorizePermission('staff:manage'), StaffController.getRoles);
router.get('/', authorizePermission(['staff:manage', 'allocations:manage', 'leave:manage', 'inventory:manage', 'exams:manage', 'marks:review']), StaffController.getAllStaff);
router.use(authorizePermission('staff:manage'), staffMutationScope);
router.post('/invitations', InvitationsController.createInvitation);
router.post('/invitations/:id/resend', InvitationsController.resendInvitation);
router.post('/invitations/:id/cancel', InvitationsController.cancelInvitation);
router.delete('/invitations/:id', InvitationsController.deleteInvitation);

// Administrator-Initiated Password, 2FA, & Email Recovery Reset
router.post('/:id/password-reset-request', authorizePermission('users.password_reset'), PasswordResetController.initiatePasswordReset);
router.post('/:id/2fa-reset', authorizePermission('users.two_factor_reset'), TwoFactorResetController.initiate2FaReset);
router.post('/:id/email-change-request', authorizePermission('users.password_reset'), EmailChangeController.initiateEmailChange);

// Staff Detail Management
router.put('/:id', StaffController.updateStaff);
router.patch('/:id/status', StaffController.toggleStatus);

export default router;
