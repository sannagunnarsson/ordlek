// UI strings for the languages area (iteration 4). Merged into the main dictionaries in src/lib/i18n.tsx.
// Add every key to both objects; sv is typed against en so a missing Swedish string is a type error.
export const en = {
  levelSetByPlacement: 'from placement test (estimate)',
  levelSetByUser: 'chosen by you',
} as const;

export const sv: Record<keyof typeof en, string> = {
  levelSetByPlacement: 'från nivåtest (uppskattad)',
  levelSetByUser: 'vald själv',
};
