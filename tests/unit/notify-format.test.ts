import { describe, expect, it } from 'vitest';
import {
  buildCustomerMessage, pushTitle, renderTemplate, templateVars,
} from '../../supabase/functions/notify-dispatch/format';

const base = {
  kind: 'booking_created' as const,
  studio: 'Студия',
  service: 'Химчистка',
  startsAt: '2026-12-26T09:00:00.000Z',
  timezone: 'Asia/Aqtobe',
  address: 'ул. Абая, 1',
};

describe('notify-dispatch format', () => {
  it('renders every advertised client template placeholder', () => {
    const text = buildCustomerMessage({
      ...base,
      customer: 'Алия',
      phone: '+7 701 000 00 00',
      car: 'Toyota Camry',
      priceCents: 1500000,
      currency: '₸',
      templateBody: '{studio}|{service}|{date}|{time}|{address}|{customer}|{phone}|{car}|{price}',
    });

    expect(text).toContain('Студия|Химчистка|');
    expect(text).toMatch(/\|ул\. Абая, 1\|Алия\|\+7 701 000 00 00\|Toyota Camry\|15[\s\u00a0\u202f]000 ₸/);
    expect(text).not.toMatch(/\{[a-z]+\}/);
  });

  it('escapes customer data substituted into templates', () => {
    const vars = templateVars({
      ...base,
      customer: '<b>Алия</b>',
      phone: '8&8',
      car: '<script>',
      priceCents: 50000,
      currency: '₸',
    });
    expect(renderTemplate('{customer} {phone} {car}', vars))
      .toBe('&lt;b&gt;Алия&lt;/b&gt; 8&amp;8 &lt;script&gt;');
  });

  it('uses event-specific push titles instead of calling every event a reminder', () => {
    expect(pushTitle('booking_created')).toBe('Вы записаны');
    expect(pushTitle('booking_reminder')).toBe('Напоминание о записи');
    expect(pushTitle('booking_followup')).toBe('Пора запланировать следующий визит');
    expect(pushTitle('booking_cancelled')).toBe('Запись отменена');
    expect(pushTitle('booking_rescheduled')).toBe('Запись перенесена');
    expect(new Set([
      pushTitle('booking_created'),
      pushTitle('booking_reminder'),
      pushTitle('booking_followup'),
    ]).size).toBe(3);
  });
});
