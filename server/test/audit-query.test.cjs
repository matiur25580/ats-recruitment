const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { buildAuditFilter, csvCell } = require('../dist/controllers/adminController');

const request = (query) => ({ query });

test('audit filters validate and compose exact identifiers and date bounds', () => {
  const actorId = '507f1f77bcf86cd799439011';
  const entityId = '507f191e810c19729de860ea';
  const result = buildAuditFilter(request({
    action: 'application.status_changed',
    entityType: 'Application',
    actorId,
    entityId,
    requestId: 'req-123',
    from: '2026-11-01T00:00:00.000Z',
    to: '2026-11-30T23:59:59.999Z',
  }));

  assert.equal(result.error, undefined);
  assert.equal(result.filter.action, 'application.status_changed');
  assert.equal(result.filter.entityType, 'Application');
  assert.ok(result.filter.actor instanceof mongoose.Types.ObjectId);
  assert.equal(result.filter.actor.toString(), actorId);
  assert.equal(result.filter.entityId.toString(), entityId);
  assert.equal(result.filter.requestId, 'req-123');
  assert.equal(result.filter.createdAt.$gte.toISOString(), '2026-11-01T00:00:00.000Z');
  assert.equal(result.filter.createdAt.$lte.toISOString(), '2026-11-30T23:59:59.999Z');
});

test('audit text search treats user input as literal text, not a regular expression', () => {
  const result = buildAuditFilter(request({ q: '.*' }));
  assert.equal(result.error, undefined);
  assert.equal(result.filter.$or[0].action.test('.*'), true);
  assert.equal(result.filter.$or[0].action.test('application.status_changed'), false);
});

test('audit filters reject malformed identifiers, action names and inverted dates', () => {
  assert.equal(buildAuditFilter(request({ actorId: 'not-an-object-id' })).error, 'Invalid actor ID');
  assert.equal(buildAuditFilter(request({ action: '.*' })).error, 'Invalid action filter');
  assert.equal(buildAuditFilter(request({ from: '2026-12-02', to: '2026-11-01' })).error, 'Start date must be before end date');
});

test('CSV cells quote delimiters and neutralize spreadsheet formulas', () => {
  assert.equal(csvCell('=HYPERLINK("https://example.test")'), '"\'=HYPERLINK(""https://example.test"")"');
  assert.equal(csvCell('candidate, "reviewed"'), '"candidate, ""reviewed"""');
  assert.equal(csvCell({ status: 'Accepted' }), '"{""status"":""Accepted""}"');
});
