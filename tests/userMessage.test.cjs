const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const source = fs.readFileSync(path.resolve(__dirname, '..', 'src/api/userMessage.ts'), 'utf8');
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const loaded = { exports: {} };
new Function('module', 'exports', 'require', js)(loaded, loaded.exports, () => {
  throw new Error('Unexpected dependency in userMessage');
});
const { userMessage } = loaded.exports;

test('user-facing messages redact internal IDs and credential-like values while keeping robot names and clean 4xx messages', () => {
  const fallback = 'Không thể hoàn tất thao tác.';
  assert.equal(userMessage('Lỗi ở 12345678-abcd-4321-9876-123456789abc', fallback), fallback);
  assert.equal(userMessage('Bearer sample-access-token', fallback), fallback);
  assert.equal(userMessage(`Request failed: ${'a'.repeat(40)}`, fallback), fallback);
  assert.equal(userMessage('MEDIA_DEVICE_NOT_CONNECTED', fallback), fallback);
  assert.equal(userMessage('Robot chưa sẵn sàng. Vui lòng thử lại.', fallback), 'Robot chưa sẵn sàng. Vui lòng thử lại.');
  // Không xóa nhầm mã robot / tên có dấu gạch dưới thường hoặc chữ-số như MAR_01, mar_v1, robot_01
  assert.equal(userMessage('MAR_01', 'Robot'), 'MAR_01');
  assert.equal(userMessage('mar_v1', 'Robot'), 'mar_v1');
  assert.equal(userMessage('robot_01', 'Robot'), 'robot_01');
  // Giữ thông báo lỗi nghiệp vụ sạch từ Backend cho các mã 400 / 409 / 422 thay vì nuốt mất message
  assert.equal(
    userMessage({ status: 400, message: 'Mật khẩu hiện tại không chính xác.' }, fallback),
    'Mật khẩu hiện tại không chính xác.'
  );
  assert.equal(
    userMessage({ status: 422, message: 'CHARGER_UNAVAILABLE: missing dock' }, fallback),
    fallback
  );
  assert.equal(
    userMessage({ status: 500, message: 'Lỗi máy chủ (500)' }, fallback),
    fallback
  );
});

test('HTTP permission failures show a safe localized message', () => {
  assert.equal(
    userMessage({ status: 403, message: 'Forbidden 12345678-abcd-4321-9876-123456789abc' }, 'Lỗi'),
    'Tài khoản của bạn chưa có quyền thực hiện thao tác này.'
  );
});
