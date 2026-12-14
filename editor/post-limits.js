export const POST_FILE_BYTES=20*1024*1024;
export const POST_BODY_CHARS=40*1024*1024;
export const POST_DRAFT_WIRE_BYTES=80*1024*1024;
export const POST_DRAFT_PATH=/^(?:drafts\/[a-zA-Z0-9_-]{1,160}\.json|(?:meetings|cards)\/draft\.json)$/;
export const POST_FILE_PATH=/^public\/uploads\/[a-zA-Z0-9_-]{1,160}\/[a-f0-9-]{36}\.(png|jpg|jpeg|gif|webp|pdf|txt|docx|ppt|pptx)$/;
