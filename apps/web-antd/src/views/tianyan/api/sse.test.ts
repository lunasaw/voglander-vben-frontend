import { describe, expect, it, vi } from 'vitest';
import { createFeedDecoder } from './sse';

describe('Tianyan authenticated stream parser', () => {
  it('accepts fragmented CRLF/multiline frames only after separators', () => {
    const emit = vi.fn();
    const push = createFeedDecoder(emit);
    push(': ping\r\n\r\nevent: ready\r');
    push('\nid: before-ready\r\ndata: {"ty');
    push('pe":"ready"}\r\n');
    expect(emit).not.toHaveBeenCalled();
    push('\r\nevent: event.upsert\nid: opaque\ndata: {\ndata: }\n\n');
    expect(emit.mock.calls).toEqual([
      ['ready', 'before-ready', '{"type":"ready"}'],
      ['event.upsert', 'opaque', '{\n}'],
    ]);
  });
  it('bounds untrusted input', () => {
    expect(() => createFeedDecoder(vi.fn())('x'.repeat(300_000))).toThrow(
      'FEED_FRAME_TOO_BIG',
    );
  });
});
