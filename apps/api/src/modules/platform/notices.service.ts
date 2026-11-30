/**
 * Notices and maintenance windows: which notices are active for a reader, and the reminder an
 * hour before a maintenance window starts – an important notification, translated for each active
 * DIRECTOR and MINISTRY user, sent once (reminder_sent_at) when the notice asks for e-mail. The
 * worker records its runs as 'notice-reminders' (recordRun). Round 3, builder C2.
 *
 * server.ts already starts and stops the worker; until it is written both do nothing.
 */
export function startNoticeRemindersWorker(): void {}

export function stopNoticeRemindersWorker(): void {}
