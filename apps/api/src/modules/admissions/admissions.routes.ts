import { Router, type RequestHandler } from 'express';
import { authenticate, authorizePermission } from '../../middleware/auth.js';
import { AdmissionsController } from './admissions.controller.js';

const router = Router();

router.use(authenticate);

function officeAccess(otherAccess: RequestHandler): RequestHandler {
  return (req, res, next) => req.user!.roleName === 'SECRETARY' ? next() : otherAccess(req, res, next);
}

const createAccess = authorizePermission('students:create');
const readAccess = authorizePermission(['students:create', 'students:approve', 'finance:view']);
const templateAccess: RequestHandler = (req, res, next) => {
  if (req.user!.roleName !== 'SECRETARY') return next();
  res.status(403).json({ success: false, message: 'CSV import is unavailable to the Secretary.' });
};
const reviewAccess: RequestHandler = (req, res, next) => {
  if (req.user!.roleName === 'HEAD_TEACHER') return next();
  res.status(403).json({ success: false, message: 'Only the Head Teacher can review admissions.' });
};

const editLearnerAccess: RequestHandler = (req, res, next) => {
  if (req.user!.roleName === 'SECRETARY' || req.user!.roleName === 'HEAD_TEACHER') return next();
  res.status(403).json({ success: false, message: 'Learner details can be edited by the Secretary or Head Teacher.' });
};

router.get('/guardians/search', officeAccess(createAccess), AdmissionsController.searchGuardians);
router.get('/classes', AdmissionsController.getClasses);
router.get('/template.csv', templateAccess, AdmissionsController.getImportTemplateCsv);
router.get('/pending', reviewAccess, AdmissionsController.getPendingAdmissions);
router.get('/my-submissions', (req, res, next) => {
  if (req.user!.roleName === 'SECRETARY') return next();
  res.status(403).json({ success: false, message: 'This list is available to the Secretary.' });
}, AdmissionsController.getMySubmissions);
router.get('/students', officeAccess(readAccess), AdmissionsController.getStudents);
router.get('/students/:id/details', editLearnerAccess, AdmissionsController.getLearnerDetails);
router.patch('/students/:id/details', editLearnerAccess, AdmissionsController.updateLearnerDetails);
router.post('/bulk-import', createAccess, AdmissionsController.bulkImportStudents);
router.post('/students', officeAccess(createAccess), AdmissionsController.admitStudent);
router.put('/students/:id/approve', reviewAccess, AdmissionsController.approveAdmission);
router.put('/students/:id/reject', reviewAccess, AdmissionsController.rejectAdmission);
router.put('/students/:id/expel', authorizePermission('students:approve'), AdmissionsController.expelStudent);
router.put('/students/:id/transfer', authorizePermission('students:transfer'), AdmissionsController.transferStudent);

export default router;
