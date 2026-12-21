import { staffMutationScope } from '../../middleware/staffScope.js';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { InvitationsController } from './invitations.controller.js';
import { StaffController } from './staff.controller.js';
import { PasswordResetController } from '../auth/passwordReset.controller.js';
import { TwoFactorResetController } from '../auth/twoFactorReset.controller.js';
import { EmailChangeController } from '../auth/emailChange.controller.js';
import { authenticate, authorizePermission } from '../../middleware/auth.js';

const router = Router();

function allowSecretaryOr(permissionCode: string | string[]) {
  const guard = authorizePermission(permissionCode);
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.user?.roleName === 'SECRETARY') return next();
    return guard(req, res, next);
  };
}

// Apply auth middleware to all staff routes
router.use(authenticate);

router.get('/roles', allowSecretaryOr('staff:manage'), StaffController.getRoles);
router.get('/', allowSecretaryOr(['staff:manage', 'allocations:manage', 'leave:manage', 'inventory:manage', 'exams:manage', 'marks:review']), StaffController.getAllStaff);

// Secretaries can invite teaching staff and manage teaching invitations directly (no Head Teacher approval).
router.post('/invitations', allowSecretaryOr('staff:manage'), staffMutationScope, InvitationsController.createInvitation);
router.post('/invitations/:id/resend', allowSecretaryOr('staff:manage'), staffMutationScope, InvitationsController.resendInvitation);
router.post('/invitations/:id/cancel', allowSecretaryOr('staff:manage'), staffMutationScope, InvitationsController.cancelInvitation);
router.delete('/invitations/:id', allowSecretaryOr('staff:manage'), staffMutationScope, InvitationsController.deleteInvitation);

// Existing staff account mutations and credential recovery remain protected by staff:manage.
router.use(authorizePermission('staff:manage'), staffMutationScope);

// Administrator-Initiated Password, 2FA, & Email Recovery Reset
router.post('/:id/password-reset-request', authorizePermission('users.password_reset'), PasswordResetController.initiatePasswordReset);
router.post('/:id/2fa-reset', authorizePermission('users.two_factor_reset'), TwoFactorResetController.initiate2FaReset);
router.post('/:id/email-change-request', authorizePermission('users.password_reset'), EmailChangeController.initiateEmailChange);

// Staff Detail Management
router.put('/:id', StaffController.updateStaff);
router.patch('/:id/status', StaffController.toggleStatus);

export default router;
