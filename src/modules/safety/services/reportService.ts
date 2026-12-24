import * as reportRepo from '../repositories/reportRepository';

import { screen } from '../../ai/services/moderationService';

export const CHILD_SAFETY = /child|minor|under.?age|csae|csam/i;

export interface SafetyReportInput {
  reporterId?: string | null;
  targetType: string;
  targetId?: string | null;
  reportedUserId?: string | null;
  details: string;
  /** Messages the reporter's phone opened and chose to send, for encrypted chats. */
  evidence?: string | null;
  attachments?: { originalName: string; storedName: string; mimeType: string; size: number }[];
}

/**
 * Files a child safety report: kept in its own table so it can't be lost among other reports, and put in the
 * moderators' queue. A person must act on it; Indian law (POCSO s.19) requires reporting to the police.
 */
export async function fileChildSafetyReport(input: SafetyReportInput) {
  const report = await reportRepo.createSafetyReport({
    reporterId: input.reporterId ?? null,
    targetType: input.targetType.slice(0, 40),
    targetId: input.targetId?.slice(0, 200) ?? null,
    reportedUserId: input.reportedUserId ?? null,
    details: input.details.slice(0, 2000),
    evidence: input.evidence?.slice(0, 8000) ?? null,
    ...(input.attachments?.length ? { attachments: { create: input.attachments } } : {}),
  });
  console.warn(`URGENT: child safety report ${report.id} (${report.targetType}) needs review`);
  screen({
    type: 'chat_report',
    id: report.id,
    userId: report.reportedUserId,
    text: report.details,
    reportReason: `URGENT CHILD SAFETY (${report.targetType} ${report.targetId ?? ''}): ${report.details}`.slice(
      0,
      500,
    ),
    rulesOnly: true,
  });
  return report;
}
