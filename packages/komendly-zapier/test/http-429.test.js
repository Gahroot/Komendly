'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { raiseFor } = require('../lib/http');

const makeZ = () => ({
  errors: {
    Error: class ZapError extends Error {
      constructor(msg, code, status) {
        super(msg);
        this.code = code;
        this.status = status;
      }
    },
    ThrottledError: class ThrottledError extends Error {
      constructor(msg, retryAfter) {
        super(msg);
        this.retryAfter = retryAfter;
      }
    },
  },
});

describe('PR E komendly-zapier 429 retry handling', () => {
  it('retries rate_limited and plain http_429 honoring Retry-After, but not quota codes', () => {
    const z = makeZ();
    assert.throws(
      () => raiseFor({ status: 429, data: { code: 'rate_limited', error: 'Slow down' }, headers: { 'retry-after': '15' } }, z),
      (err) => err instanceof z.errors.ThrottledError && err.retryAfter === 15,
    );
    assert.throws(
      () => raiseFor({ status: 429, data: {}, getHeader: (k) => (k === 'retry-after' ? '30' : undefined) }, z),
      (err) => err instanceof z.errors.ThrottledError && err.retryAfter === 30,
    );
    assert.throws(
      () => raiseFor({ status: 429, data: {} }, z),
      (err) => err instanceof z.errors.ThrottledError && err.retryAfter === 60,
    );
    assert.throws(
      () => raiseFor({ status: 429, data: { code: 'daily_limit', error: 'Quota used' } }, z),
      (err) => err instanceof z.errors.Error && !(err instanceof z.errors.ThrottledError) && err.code === 'daily_limit',
    );
  });
});
