import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { schoolEventAudienceLimit, schoolEventRecipientKinds, schoolEventTypes } from '@school/shared/types';
import { authenticate } from '../../middleware/auth.js';
import { publicErrorMessage } from '../../utils/publicError.js';
import { eventContacts } from './schoolEventContacts.js';
import { EventParentGroups } from './schoolEventParentGroups.js';
import { SchoolEventError, SchoolEventsService } from './schoolEvents.service.js';

const router = Router();
router.use(authenticate);

const requireSecretary: RequestHandler = (req, res, next) => {
  if (req.user?.roleName !== 'SECRETARY') {
    return res.status(403).json({ success: false, message: 'Only the school secretary can manage school events.' });
  }
  next();
};

const kind = z.enum(schoolEventRecipientKinds);
const uuid = z.uuid();
const phone = z.string().trim().min(1).max(20);
const contactSchema = z.object({ id: uuid, kind, name: z.string().min(1).max(320), phone });
const time = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).nullable();
const eventSchema = z.object({
  id: uuid, title: z.string().trim().min(1).max(200), eventType: z.enum(schoolEventTypes),
  eventDate: z.iso.date(), startTime: time, endTime: time,
  location: z.string().trim().max(150).nullable(), description: z.string().trim().max(2000).nullable(),
}).refine((event) => !event.endTime || !!event.startTime && event.endTime > event.startTime, {
  message: 'Enter an end time after the start time.', path: ['endTime'],
});
const smsText = z.string().trim().min(1).max(480);
const noticeBase = z.strictObject({ requestId: uuid, message: smsText });
const staffContacts = z.array(contactSchema.extend({ kind: z.enum(['STAFF', 'EXTERNAL_STAFF']) }));
const noticeSchema = z.union([
  noticeBase.extend({ contacts: z.array(contactSchema).min(1) }),
  noticeBase.extend({ allParents: z.string().regex(/^[a-f0-9]{64}$/), contacts: staffContacts.optional() }),
  z.strictObject({ requestId: uuid, template: smsText, contacts: z.array(contactSchema).min(1).max(schoolEventAudienceLimit) }),
]);

function respond(action: (req: Request) => Promise<unknown>, fallback: string, status = 200) {
  return async (req: Request, res: import('express').Response) => {
    try {
      res.status(status).json({ success: true, data: await action(req) });
    } catch (error) {
      const message = error instanceof z.ZodError
        ? error.issues.find((issue) => issue.path[0] === 'endTime' && issue.code === 'custom')?.message ?? 'Check the required fields and try again.'
        : publicErrorMessage(error, fallback);
      res.status(error instanceof SchoolEventError ? error.status : error instanceof z.ZodError ? 400 : 500).json({ success: false, message });
    }
  };
}

router.get('/', respond(() => SchoolEventsService.list(), 'Could not load events.'));
router.post('/', requireSecretary, respond((req) => SchoolEventsService.create(eventSchema.parse(req.body), req.user!.id), 'Could not create the event.', 201));
router.get('/contacts', requireSecretary, respond((req) => {
  const input = z.object({ q: z.string().trim().min(2).max(100).optional(), kind }).parse(req.query);
  if (input.q) return eventContacts(input.kind, { q: input.q });
  if (input.kind === 'PARENT') throw new SchoolEventError('Enter a parent or learner name to search.', 400);
  return eventContacts(input.kind, { all: true });
}, 'Could not search for recipients.'));
router.get('/parent-audience', requireSecretary, respond(() => SchoolEventsService.parentAudience(), 'Could not load the parent audience.'));
router.post('/parent-audience', requireSecretary, respond((req) => {
  const { contacts } = z.strictObject({ contacts: staffContacts }).parse(req.body);
  return SchoolEventsService.previewCombinedAudience(contacts);
}, 'Could not review the combined audience.'));
router.get('/parent-groups', requireSecretary, respond(() => EventParentGroups.list(), 'Could not load parent groups.'));
router.post('/parent-groups', requireSecretary, respond((req) => {
  const input = z.strictObject({
    name: z.string().trim().min(1).max(100),
    guardianIds: z.array(uuid).min(1),
  }).parse(req.body);
  return EventParentGroups.create(input.name, input.guardianIds, req.user!.id);
}, 'Could not save the parent group.', 201));
router.get('/parent-groups/:id', requireSecretary, respond((req) => EventParentGroups.recipients(uuid.parse(req.params.id)), 'Could not load the parent group.'));
router.post('/external-staff', requireSecretary, respond((req) => {
  const input = z.object({ name: z.string().trim().min(1).max(150), phone }).parse(req.body);
  return SchoolEventsService.addExternalStaff(input.name, input.phone, req.user!.id);
}, 'Could not save the external staff contact.', 201));
router.get('/notices/:id/messages', requireSecretary, respond((req) => {
  const offset = z.coerce.number().int().min(0).max(2_147_483_647).optional().parse(req.query.offset);
  return SchoolEventsService.messageHistory(uuid.parse(req.params.id), offset);
}, 'Could not load the announcement.'));
router.post('/messages/:id/check-delivery', requireSecretary, respond(async (req) => {
  await SchoolEventsService.checkDelivery(uuid.parse(req.params.id));
  return null;
}, 'Could not check SMS delivery.'));
router.get('/:id/notices', requireSecretary, respond((req) => SchoolEventsService.recentNotices(uuid.parse(req.params.id)), 'Could not load announcements.'));
router.post('/:id/notices', requireSecretary, respond((req) => {
  const input = noticeSchema.parse(req.body);
  return SchoolEventsService.queueNotice(uuid.parse(req.params.id), input.requestId, input, req.user!.id);
}, 'Could not queue the announcement. Check the event’s announcements before retrying.', 202));

export default router;
