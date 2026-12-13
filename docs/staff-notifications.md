# Staff notifications

The top-right bell is available in every signed-in staff workspace. It shows an unread count, opens the inbox, and links to the relevant work page. Opening a notification marks it read. Role checks on the destination page still apply.

## Delivery

User and worker changes write notification rows inside the same PostgreSQL transaction as the change. A rolled-back change produces no alert. PostgreSQL delivers a signal after commit over a single LISTEN connection per API instance. The API relays signals over authenticated server-sent events. An idle bell receives transport keep-alives, which use no database queries. The browser loads the inbox once when opening a signed-in workspace, when the bell is opened, after committed changes, or after recovering a broken connection. There is no inbox timer fetching data.

The listener needs a direct PostgreSQL session. Configure `NOTIFICATIONS_DATABASE_URL` on the API service when `DATABASE_URL` uses a transaction pooler. The app derives the direct hostname for conventional Neon `-pooler` hostnames. Both connection strings must point to the same database. Use the provider’s SSL settings on the direct connection. Database initialization installs the inbox, deadline tables, and workflow triggers.

Exam-result and school-event SMS workers sleep while idle. Queue inserts wake the workers, and expired leases are recovered at their recorded deadline. Open progress panels refresh on committed delivery updates. HostPinnacle delivery checks for individual messages remain user-triggered.

## Deadlines

Attendance reminders are planned from the Head Teacher’s current term and the configured timetable school days and dismissal time. The class teacher or stand-in receives a reminder at dismissal. If the register is still missing 90 minutes later, the Deputy Head receives an escalation. A later submission alerts the people who received that escalation. The scheduler waits for the next stored deadline and checks the affected registers when it fires.

Inventory overdue alerts fire the day after the expected return date. New checkouts made by selecting a staff member are linked to their account. Older checkouts with a free-text recipient can still alert the Deputy Head, who can see that recipient in the inventory ledger.

## Privacy and scope

Inbox entries contain the information needed for the handoff. The related work page holds learner details, financial decisions, and marks. Parent notices and announcements to external staff continue through the school’s SMS workflow. Official letters stay out of the staff inbox.
