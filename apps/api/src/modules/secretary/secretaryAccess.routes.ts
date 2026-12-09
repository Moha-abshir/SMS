import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { secretaryActivities } from '@school/shared';
import { authenticate } from '../../middleware/auth.js';
import { logServerError } from '../../utils/publicError.js';
import {
  listSecretaries, readSecretarySettings, saveSecretarySettings, SecretaryAccessError,
} from './secretaryAccess.js';

const selectionInput = z.object({
  version: z.int().nonnegative(),
  selections: z.partialRecord(
    z.enum(secretaryActivities.map(({ id }) => id)),
    z.enum(['direct', 'review', 'automatic']),
  ),
}).superRefine(({ selections }, context) => {
  for (const { id, approval } of secretaryActivities) {
    const mode = selections[id];
    if (mode && (mode === 'direct') === approval)
      context.addIssue({ code: 'custom', message: 'Invalid approval mode for the selected activity.' });
  }
});

const router = Router();
router.use(authenticate);

function withRole(
  role: 'SECRETARY' | 'HEAD_TEACHER',
  action: (req: Parameters<RequestHandler>[0]) => Promise<unknown>,
): RequestHandler {
  return async (req, res) => {
    if (req.user?.roleName !== role) {
      res.status(403).json({ success: false, message: 'Access denied.' });
      return;
    }
    try {
      res.json({ success: true, data: await action(req) });
    } catch (error) {
      if (error instanceof SecretaryAccessError) {
        res.status(error.status).json({ success: false, message: error.message });
      } else if (error instanceof z.ZodError) {
        res.status(400).json({ success: false, message: 'Check the selected activities and approval settings.' });
      } else {
        logServerError('Secretary access request failed', error);
        res.status(503).json({ success: false, message: 'Could not load or save Secretary access. Try again.' });
      }
    }
  };
}

router.get('/mine', withRole('SECRETARY', async (req) => {
  const { selections, version } = await readSecretarySettings(req.user!.id);
  const activities = secretaryActivities.filter(({ available }) => available);
  return {
    version, activities,
    selections: Object.fromEntries(activities.filter(({ id }) => selections[id]).map(({ id }) => [id, selections[id]])),
  };
}));
router.get('/', withRole('HEAD_TEACHER', async () => ({
  secretaries: await listSecretaries(), activities: secretaryActivities,
})));
router.get('/:userId', withRole('HEAD_TEACHER', (req) => readSecretarySettings(z.uuid().parse(req.params.userId))));
router.put('/:userId', withRole('HEAD_TEACHER', (req) => {
  const { version, selections } = selectionInput.parse(req.body);
  return saveSecretarySettings(z.uuid().parse(req.params.userId), req.user!.id, version, selections);
}));

export default router;
