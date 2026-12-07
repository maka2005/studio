import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BootstrapLoading } from './BootstrapLoading';

describe('BootstrapLoading', () => {
  afterEach(() => {
    window.history.replaceState({}, '', '/');
    vi.useRealTimers();
  });

  it('показывает центрированный статус загрузки', () => {
    render(<BootstrapLoading />);

    expect(screen.getByRole('status', { name: 'Загрузка Renvio' })).toBeTruthy();
    expect(screen.getByText('Открываем Renvio')).toBeTruthy();
    expect(screen.queryByText('renvio')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Обновить страницу' })).toBeNull();
  });

  it('предлагает обновить страницу, если загрузка затянулась', () => {
    vi.useFakeTimers();
    render(<BootstrapLoading />);

    act(() => vi.advanceTimersByTime(10_000));

    expect(screen.getByRole('button', { name: 'Обновить страницу' })).toBeTruthy();
  });

  it('не показывает заставку на страницах организации /s/', () => {
    window.history.replaceState({}, '', '/s/demo/booking');

    const { container } = render(<BootstrapLoading />);

    expect(container.innerHTML).toBe('');
  });
});
