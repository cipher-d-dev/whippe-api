export enum NotificationType {
  ACCOUNT_APPROVED = 'ACCOUNT_APPROVED',
  ACCOUNT_REJECTED = 'ACCOUNT_REJECTED',
  SUPERVISOR_ASSIGNED = 'SUPERVISOR_ASSIGNED',
  TASK_ASSIGNED = 'TASK_ASSIGNED',
  TASK_FEEDBACK = 'TASK_FEEDBACK',
  SUBMISSION_APPROVED = 'SUBMISSION_APPROVED',
  SUBMISSION_CHANGES_REQUESTED = 'SUBMISSION_CHANGES_REQUESTED',
  EVALUATION_SUBMITTED = 'EVALUATION_SUBMITTED',
  DOCUMENT_STATUS_CHANGED = 'DOCUMENT_STATUS_CHANGED',
  REPORT_REVIEWED = 'REPORT_REVIEWED',
  NEW_INTERN_PENDING = 'NEW_INTERN_PENDING',
  ATTENDANCE_FLAGGED = 'ATTENDANCE_FLAGGED',
  DOCUMENT_UPLOADED = 'DOCUMENT_UPLOADED',
  REPORT_SUBMITTED = 'REPORT_SUBMITTED',
  BROADCAST = 'BROADCAST',
  FACE_PHOTO_SUBMITTED = 'FACE_PHOTO_SUBMITTED',   // to HR: a reference photo is waiting for approval
  FACE_PHOTO_REVIEWED = 'FACE_PHOTO_REVIEWED',     // to intern: approved, or retake needed
  CHAT_REPORTED = 'CHAT_REPORTED',
  ONBOARDING_SUBMITTED = 'ONBOARDING_SUBMITTED',   // to HR: an intern filled in / updated their details
  ONBOARDING_REVIEWED = 'ONBOARDING_REVIEWED',     // to intern: approved, or changes requested
  DETAILS_CHANGE_REQUEST = 'DETAILS_CHANGE_REQUEST', // to HR: intern asks to change locked details
  TIME_OFF_REQUESTED = 'TIME_OFF_REQUESTED',       // to HR: an intern asked for time off
  TIME_OFF_DECIDED = 'TIME_OFF_DECIDED',           // to intern and their supervisor(s)
  ABSENCE_ALERT = 'ABSENCE_ALERT',                 // to HR: interns missed work without approved time off
  QUERY_ISSUED = 'QUERY_ISSUED',                   // to intern: a query from HR, or its outcome
  QUERY_ANSWERED = 'QUERY_ANSWERED',               // to HR: the intern replied to a query
}
