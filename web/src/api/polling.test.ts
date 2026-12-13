import { describe, it, expect } from 'vitest';
import { ApiError, ForbiddenError, UnauthorizedError } from './errors';
import { pollUnlessDenied } from './polling';

describe('pollUnlessDenied', () => {
  const next = (error: Error | null) => pollUnlessDenied(5000)({ state: { error } });

  it('polls at the interval while nothing failed', () => {
    expect(next(null)).toBe(5000);
  });

  it('stops after a 401 or a 403', () => {
    expect(next(new UnauthorizedError())).toBe(false);
    expect(next(new ForbiddenError())).toBe(false);
  });

  it('keeps polling after other failures, which may pass', () => {
    expect(next(new Error('Failed to fetch'))).toBe(5000);
    expect(next(new ApiError('INTERNAL_ERROR', 'Broken', 500))).toBe(5000);
    expect(next(new ApiError('NOT_FOUND', 'Not found', 404))).toBe(5000);
  });
});
