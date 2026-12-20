import { Router, type RequestHandler } from 'express';
import multer from 'multer';
import { authenticate, authorizePermission, hasDelegatedPermission } from '../../middleware/auth.js';
import { AdmissionsController } from './admissions.controller.js';

const router = Router();

router.use(authenticate);

function officeAccess(otherAccess: RequestHandler): RequestHandler {
  return (req, res, next) => req.user!.roleName === 'SECRETARY' ? next() : otherAccess(req, res, next);
}

const createAccess = authorizePermission('students:create');
const readAccess = authorizePermission(['students:create', 'students:approve', 'finance:view']);
const uploadExcel = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
}).single('file');
const excelUploadMiddleware: RequestHandler = (req, res, next) => {
  if (!req.is('multipart/form-data')) return next();
  uploadExcel(req, res, (error) => {
    if (error) {
      return res.status(400).json({ success: false, message: 'Upload one Excel (.xlsx) file of at most 10 MB.' });
    }
    next();
  });
};
const reviewAccess: RequestHandler = (req, res, next) => {
  if (req.user!.roleName === 'HEAD_TEACHER' || hasDelegatedPermission(req, 'admissions:review')) return next();
  res.status(403).json({ success: false, message: 'Only the Head Teacher can review admissions.' });
};

const editLearnerAccess: RequestHandler = (req, res, next) => {
  if (
    req.user!.roleName === 'SECRETARY' ||
    req.user!.roleName === 'HEAD_TEACHER' ||
    hasDelegatedPermission(req, 'students:create') ||
    hasDelegatedPermission(req, 'admissions:review')
  ) return next();
  res.status(403).json({ success: false, message: 'Learner details can be edited by the Secretary or Head Teacher.' });
};

const secretaryOnly: RequestHandler = (req, res, next) => {
  if (req.user!.roleName === 'SECRETARY') return next();
  res.status(403).json({ success: false, message: 'This action is available to the Secretary.' });
};

router.get('/guardians/search', officeAccess(createAccess), AdmissionsController.searchGuardians);
router.get('/classes', AdmissionsController.getClasses);
router.get('/template.xlsx', officeAccess(createAccess), AdmissionsController.getImportTemplateXlsx);
router.get('/template.csv', officeAccess(createAccess), AdmissionsController.getImportTemplateCsv);
router.get('/pending', reviewAccess, AdmissionsController.getPendingAdmissions);
router.get('/my-submissions', secretaryOnly, AdmissionsController.getMySubmissions);
router.post('/transfer-requests', secretaryOnly, AdmissionsController.requestTransfer);
router.get('/transfer-requests/pending', reviewAccess, AdmissionsController.getPendingTransferRequests);
router.get('/transfer-requests/my-submissions', secretaryOnly, AdmissionsController.getMyTransferRequests);
router.put('/transfer-requests/:id/approve', reviewAccess, AdmissionsController.approveTransferRequest);
router.put('/transfer-requests/:id/reject', reviewAccess, AdmissionsController.rejectTransferRequest);
router.get('/students', officeAccess(readAccess), AdmissionsController.getStudents);
router.get('/archived-students', editLearnerAccess, AdmissionsController.getArchivedStudents);
router.get('/students/:id/exit-balance', editLearnerAccess, AdmissionsController.getLearnerExitBalance);
router.get('/students/:id/details', editLearnerAccess, AdmissionsController.getLearnerDetails);
router.patch('/students/:id/details', editLearnerAccess, AdmissionsController.updateLearnerDetails);
router.post('/bulk-import/parse', officeAccess(createAccess), excelUploadMiddleware, AdmissionsController.parseBulkImportExcel);
router.post('/bulk-import', officeAccess(createAccess), excelUploadMiddleware, AdmissionsController.bulkImportStudents);
router.post('/students', officeAccess(createAccess), AdmissionsController.admitStudent);
router.put('/students/:id/approve', reviewAccess, AdmissionsController.approveAdmission);
router.put('/students/:id/reject', reviewAccess, AdmissionsController.rejectAdmission);
router.put('/students/:id/expel', authorizePermission('students:approve'), AdmissionsController.expelStudent);
router.put('/students/:id/transfer', authorizePermission('students:transfer'), AdmissionsController.transferStudent);

export default router;
