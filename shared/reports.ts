// What a learner can report about a word or a sentence. `answer` = "my answer should be accepted".
export const REPORT_CATEGORIES = ['answer', 'translation', 'missing', 'example', 'difficulty', 'other'] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];
export const REPORT_STATUSES = ['open', 'approved', 'rejected', 'resolved'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];
