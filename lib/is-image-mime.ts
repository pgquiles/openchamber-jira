// Single source for image mime check, used by service and panel.
// Duplicated check previously lived in service/jira-items.ts and panel/view.ts.
export const isImageMime = (mime: string): boolean => mime.toLowerCase().startsWith('image/');
