// Shared by the server, which enforces it, and the forms, which check it before sending.
export const MIN_ACCESS_CODE_LENGTH = 4;
// Far above any real code; refusing longer ones bounds the work a request can cause.
export const MAX_ACCESS_CODE_LENGTH = 256;
