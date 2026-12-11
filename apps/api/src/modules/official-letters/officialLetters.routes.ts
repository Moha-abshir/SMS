import { Router, type RequestHandler } from 'express';
import { authenticate, authorizePermission } from '../../middleware/auth.js';
import { OfficialLettersController } from './officialLetters.controller.js';

const router = Router();

router.use(authenticate);

const printAccess: RequestHandler = (req, res, next) => {
  if (['HEAD_TEACHER', 'SECRETARY'].includes(req.user!.roleName)) return next();
  res.status(403).json({ success: false, message: 'Official letter access denied.' });
};
router.get('/', printAccess, OfficialLettersController.getLetters);
router.get('/:id/print', printAccess, OfficialLettersController.getLetterPrintData);
router.post('/', authorizePermission('letters:manage'), OfficialLettersController.createLetter);
router.delete('/:id', authorizePermission('letters:manage'), OfficialLettersController.deleteLetter);

export default router;
