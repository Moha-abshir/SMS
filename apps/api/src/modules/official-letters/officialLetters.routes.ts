import { Router, type RequestHandler } from 'express';
import { authenticate, authorizePermission } from '../../middleware/auth.js';
import { OfficialLettersController } from './officialLetters.controller.js';
import { secretaryOnlyActivities } from '../secretary/secretaryAccess.js';

const router = Router();

router.use(authenticate);

const secretaryPrintAccess = secretaryOnlyActivities('letters.print');
const printAccess: RequestHandler = (req, res, next) => {
  if (req.user!.roleName === 'HEAD_TEACHER') return next();
  if (req.user!.roleName === 'SECRETARY') return secretaryPrintAccess(req, res, next);
  res.status(403).json({ success: false, message: 'Official letter access denied.' });
};
router.get('/', printAccess, OfficialLettersController.getLetters);
router.get('/:id/print', printAccess, OfficialLettersController.getLetterPrintData);
router.post('/', authorizePermission('letters:manage'), OfficialLettersController.createLetter);
router.delete('/:id', authorizePermission('letters:manage'), OfficialLettersController.deleteLetter);

export default router;
