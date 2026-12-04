// HTTP errors can contain database details, credentials or internal identifiers.
// Keep the original object available to the caller for status/code handling.
export function userMessage(value: unknown, fallback: string): string {
  if (typeof value === 'object' && value !== null && 'status' in value) {
    const status = (value as { status?: unknown }).status;
    if (status === 0) {
      const clientCode =
        'code' in value && typeof (value as { code?: unknown }).code === 'string'
          ? (value as { code: string }).code
          : '';
      if (clientCode !== 'CLIENT_REQUEST_ERROR') {
        return 'Không thể kết nối. Hãy kiểm tra mạng và thử lại.';
      }
    } else if (status === 403) {
      return 'Tài khoản của bạn chưa có quyền thực hiện thao tác này.';
    } else if (status === 408) {
      return 'Máy chủ phản hồi chậm. Vui lòng thử lại.';
    } else if (status === 429) {
      return 'Có nhiều yêu cầu cùng lúc. Vui lòng thử lại sau.';
    }
  }

  const text =
    typeof value === 'string'
      ? value.trim()
      : value instanceof Error
        ? value.message.trim()
        : typeof value === 'object' &&
            value !== null &&
            'message' in value &&
            typeof (value as { message?: unknown }).message === 'string'
          ? (value as { message: string }).message.trim()
          : '';

  if (!text || text.length > 480) return fallback;
  if (/^Lỗi máy chủ \(\d+\)$/i.test(text)) return fallback;

  const internalId =
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\b[0-9a-f]{16,}\b/i;
  const sensitive =
    /\b(?:bearer|authorization|password|secret|jwt|api[-_ ]?key|idempotency[-_ ]?key)\b|eyJ[\w-]+\.|\b\w+(?:Id|_id)\s*[:=]|\b[A-Za-z0-9_-]{32,}\b/i;
  // Case-sensitive enum check so equipment codes like MAR_01, mar_v1, robot_1 are preserved while raw BE codes like MEDIA_DEVICE_NOT_CONNECTED or LOW_BATTERY are redacted.
  const screamingEnumCode = /\b[A-Z]{2,}(?:_[A-Z]{2,})+(?:_[A-Z0-9]+)*\b/;
  const diagnostic =
    /:\/\/|\/(?:api|auth|media-sessions|storage|uploads|data|private|var)\/|[a-z]:\\|[{}<>]|\b(?:exception|stacktrace|SQLSTATE)\b|\b(?:select .+ from|insert into)\b/i;

  return internalId.test(text) ||
    sensitive.test(text) ||
    screamingEnumCode.test(text) ||
    diagnostic.test(text)
    ? fallback
    : text;
}
