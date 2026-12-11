import { Router, type RequestHandler } from 'express';
import { authenticate, authorizePermission } from '../../middleware/auth.js';
import { AdmissionsController } from './admissions.controller.js';
import { secretaryOnlyActivities } from '../secretary/secretaryAccess.js';
import type { SecretaryActivityId } from '@school/shared';

const router = Router();

router.use(authenticate);

function admissionAccess(otherAccess: RequestHandler, ...activities: SecretaryActivityId[]): RequestHandler {
  const secretaryAccess = secretaryOnlyActivities(...activities);
  return (req, res, next) => (req.user!.roleName === 'SECRETARY' ? secretaryAccess : otherAccess)(req, res, next);
}
const createAccess = authorizePermission('students:create');
const readAccess = authorizePermission(['students:create', 'students:approve', 'finance:view']);
const authenticatedAccess: RequestHandler = (_req, _res, next) => next();
const reviewAccess: RequestHandler = (req, res, next) => {
  if (req.user!.roleName === 'HEAD_TEACHER') return next();
  res.status(403).json({ success: false, message: 'Only the Head Teacher can review admissions.' });
};

router.get('/guardians/search', admissionAccess(createAccess, 'admissions.submit'), AdmissionsController.searchGuardians);
router.get('/classes', admissionAccess(authenticatedAccess, 'admissions.view', 'admissions.submit', 'admissions.import'), AdmissionsController.getClasses);
router.get('/template.csv', admissionAccess(authenticatedAccess, 'admissions.import'), AdmissionsController.getImportTemplateCsv);
router.get('/pending', reviewAccess, AdmissionsController.getPendingAdmissions);
router.get('/my-submissions', (req, res, next) => {
  if (req.user!.roleName === 'SECRETARY') return next();
  res.status(403).json({ success: false, message: 'This list is available to the Secretary.' });
}, secretaryOnlyActivities('admissions.view', 'admissions.submit', 'admissions.import'), AdmissionsController.getMySubmissions);
router.get('/students', admissionAccess(readAccess, 'admissions.view'), AdmissionsController.getStudents);
router.post('/bulk-import', admissionAccess(createAccess, 'admissions.import'), AdmissionsController.bulkImportStudents);
router.post('/students', admissionAccess(createAccess, 'admissions.submit'), AdmissionsController.admitStudent);
router.put('/students/:id/approve', reviewAccess, AdmissionsController.approveAdmission);
router.put('/students/:id/reject', reviewAccess, AdmissionsController.rejectAdmission);
router.put('/students/:id/expel', authorizePermission('students:approve'), AdmissionsController.expelStudent);
router.put('/students/:id/transfer', authorizePermission('students:transfer'), AdmissionsController.transferStudent);

export default router;
