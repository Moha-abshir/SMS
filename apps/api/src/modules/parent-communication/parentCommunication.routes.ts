import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { measureSms, parentSmsReasons } from '@school/shared/types';
import { authenticate } from '../../middleware/auth.js';
import { requireParentSmsAccess } from '../../middleware/parentSmsAccess.js';
import { publicErrorMessage } from '../../utils/publicError.js';
import { ParentCommunicationError, ParentCommunicationService } from './parentCommunication.service.js';

const router = Router();
router.use(authenticate, requireParentSmsAccess);
const reason = z.enum(parentSmsReasons);
const id = z.uuid();
const search = z.object({ q: z.string().trim().min(2).max(100), reason });
const sms = z.object({
  requestId: id,
  studentId: id,
  guardianId: id,
  phoneNumber: z.string().trim().min(1).max(20),
  reason,
  message: z.string().trim().min(1).max(480).refine((value) => measureSms(value).segments === 1, 'Keep the message within one SMS segment.'),
});

function respond(action: (req: Request) => Promise<unknown>, fallback: string) {
  return async (req: Request, res: Response) => {
    try {
      const data = await action(req);
      res.json({ success: true, data });
    } catch (error) {
      if (error instanceof z.ZodError) {
        res.status(400).json({ success: false, message: error.issues.some((issue) => issue.path[0] === 'message') ? 'Enter a message that fits within one SMS segment.' : 'Check the recipient and reason, then try again.' });
        return;
      }
      res.status(error instanceof ParentCommunicationError ? error.status : 500)
        .json({ success: false, message: publicErrorMessage(error, fallback) });
    }
  };
}

router.get('/learners', respond((req) => {
  const input = search.parse(req.query);
  return ParentCommunicationService.search(input.q, input.reason);
}, 'Could not search for learners.'));
router.get('/learners/:studentId/messages', respond((req) => ParentCommunicationService.history(id.parse(req.params.studentId)), 'Could not load message history.'));
router.post('/messages', respond((req) => ParentCommunicationService.send(sms.parse(req.body), req.user!.id), 'Could not confirm SMS submission. Check message history before trying again.'));
router.post('/messages/:id/check-delivery', respond(async (req) => {
  await ParentCommunicationService.refreshDelivery(id.parse(req.params.id));
  return null;
}, 'Could not check SMS delivery.'));

export default router;
