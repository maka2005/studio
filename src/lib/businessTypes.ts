/**
 * Типы бизнеса: человекочитаемое название (для формы и заявок) и стабильный код (config.business_type организации).
 * Тот же словарь продублирован в supabase/functions/platform-admin/index.ts (businessTypeCode): при изменении правьте оба места.
 */
export const BUSINESS_TYPES = [
  { code: 'autoservice', label: 'СТО / автосервис' },
  { code: 'detailing', label: 'Детейлинг-студия' },
  { code: 'carwash', label: 'Автомойка' },
  { code: 'tires', label: 'Шиномонтаж' },
  { code: 'barbershop', label: 'Барбершоп' },
  { code: 'beauty', label: 'Салон красоты' },
  { code: 'other', label: 'Другое' },
] as const;

export type BusinessTypeCode = (typeof BUSINESS_TYPES)[number]['code'];

const AUTO_CODES: readonly BusinessTypeCode[] = ['autoservice', 'detailing', 'carwash', 'tires'];

export type BusinessTerms = {
  resource: string;
  resourcePlural: string;
  resourceGenitive: string;
  resourceTitle: string;
  arrivalAction: string;
  finishAction: string;
  customerExtra: string;
};

/** Термины для кабинета владельца: одна модель данных, понятные слова для ниши. */
export function businessTerms(type?: string | null): BusinessTerms {
  if (isAutoBusiness(type)) return {
    resource: 'пост', resourcePlural: 'посты', resourceGenitive: 'постов', resourceTitle: 'Команда и рабочие посты',
    arrivalAction: 'Автомобиль принят', finishAction: 'Автомобиль готов', customerExtra: 'Автомобиль',
  };
  if (type === 'barbershop') return {
    resource: 'мастер', resourcePlural: 'мастера', resourceGenitive: 'мастеров', resourceTitle: 'Команда и мастера',
    arrivalAction: 'Клиент пришёл', finishAction: 'Завершить визит', customerExtra: 'Пожелания',
  };
  return {
    resource: 'специалист', resourcePlural: 'специалисты', resourceGenitive: 'специалистов', resourceTitle: 'Команда и специалисты',
    arrivalAction: 'Клиент пришёл', finishAction: 'Завершить визит', customerExtra: 'Пожелания',
  };
}

/** Авто-категории видят поле «Автомобиль», остальные — нейтральное «Пожелания». */
export function isAutoBusiness(type?: string | null): boolean {
  return !type || AUTO_CODES.includes(type as BusinessTypeCode);
}

/** Условное название назначаемого ресурса в кабинете и записи. */
export function resourceTerm(type?: string | null) {
  return businessTerms(type).resource;
}

/** Имя ресурса по умолчанию при создании новой организации. */
export function defaultResourceName(type?: string | null): string {
  if (isAutoBusiness(type)) return 'Пост 1';
  return businessTerms(type).resource === 'мастер' ? 'Мастер 1' : 'Специалист 1';
}

/** Подпись и запасное значение для дополнительного поля записи. */
export function extraField(type?: string | null) {
  return isAutoBusiness(type)
    ? { label: 'Автомобиль', placeholder: 'Например, Toyota Camry', empty: '', error: 'Проверьте автомобиль.' }
    : { label: 'Пожелания', placeholder: 'Например, мастер или пожелания', empty: 'Без пожеланий', error: 'Проверьте пожелания.' };
}

/** Название из заявки (или уже готовый код) → код. Неизвестное значение считается «other». */
export function businessTypeCode(value: string): BusinessTypeCode {
  const v = value.trim().toLowerCase();
  const hit = BUSINESS_TYPES.find((t) => t.label.toLowerCase() === v || t.code === v);
  return hit ? hit.code : 'other';
}
