import { effectScope, nextTick, ref } from 'vue';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useHoverToggle } from '../use-hover-toggle';

describe('useHoverToggle', () => {
  let scope: ReturnType<typeof effectScope>;

  beforeEach(() => {
    vi.useFakeTimers();
    scope = effectScope();
  });

  afterEach(() => {
    scope.stop();
    vi.useRealTimers();
  });

  function setup(enterDelay = 0) {
    const button = document.createElement('button');
    const controls = scope.run(() =>
      useHoverToggle(ref(button), { enterDelay, leaveDelay: () => 500 }),
    );
    if (!controls) throw new Error('Expected an active effect scope');
    const [open, hover] = controls;
    async function move(event: 'mouseenter' | 'mouseleave') {
      await nextTick();
      button.dispatchEvent(new MouseEvent(event));
      await nextTick();
    }
    return { hover, move, open };
  }

  it('keeps a menu opened by click when hover is disabled on mount', () => {
    const { hover, open } = setup();
    hover.disable();
    vi.advanceTimersByTime(350);
    open.value = true;
    vi.advanceTimersByTime(149);
    expect(open.value).toBe(true);
    vi.advanceTimersByTime(1);
    expect(open.value).toBe(true);
  });

  it('does not reopen a dismissed menu after disabling a pending enter', async () => {
    const { hover, move, open } = setup(120);
    await move('mouseenter');
    vi.advanceTimersByTime(119);
    expect(open.value).toBe(false);
    hover.disable();
    vi.advanceTimersByTime(1);
    expect(open.value).toBe(false);
  });

  it('does not close the menu after disabling a pending leave', async () => {
    const { hover, move, open } = setup();
    await move('mouseenter');
    expect(open.value).toBe(true);
    await move('mouseleave');
    vi.advanceTimersByTime(499);
    hover.disable();
    vi.advanceTimersByTime(1);
    expect(open.value).toBe(true);
  });

  it('still honors both delays when hover is enabled again', async () => {
    const { hover, move, open } = setup(120);
    hover.disable();
    hover.enable();
    await move('mouseenter');
    vi.advanceTimersByTime(119);
    expect(open.value).toBe(false);
    vi.advanceTimersByTime(1);
    expect(open.value).toBe(true);
    await move('mouseleave');
    vi.advanceTimersByTime(499);
    expect(open.value).toBe(true);
    vi.advanceTimersByTime(1);
    expect(open.value).toBe(false);
  });

  it('cancels a delayed toggle when disposed', async () => {
    const { move, open } = setup(120);
    await move('mouseenter');
    scope.stop();
    vi.advanceTimersByTime(120);
    expect(open.value).toBe(false);
  });
});
