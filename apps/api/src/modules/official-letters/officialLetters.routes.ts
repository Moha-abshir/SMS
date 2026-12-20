import { Router, type RequestHandler } from 'express';
import { authenticate, authorizePermission } from '../../middleware/auth.js';
import { OfficialLettersController } from './officialLetters.controller.js';

const router = Router();

router.use(authenticate);

const headTeacherAccess: RequestHandler = (req, res, next) => {
  if (req.user?.roleName === 'HEAD_TEACHER') return next();
  res.status(403).json({ success: false, message: 'Official letter access denied.' });
};
router.get('/', headTeacherAccess, OfficialLettersController.getLetters);
router.get('/:id/print', headTeacherAccess, OfficialLettersController.getLetterPrintData);
router.post('/', authorizePermission('letters:manage'), OfficialLettersController.createLetter);
router.put('/:id', authorizePermission('letters:manage'), OfficialLettersController.updateLetter);
router.delete('/:id', authorizePermission('letters:manage'), OfficialLettersController.deleteLetter);

export default router;
