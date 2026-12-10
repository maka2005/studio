import { useEffect, useState } from 'react';

export function BootstrapLoading({ overlay = false }: { overlay?: boolean } = {}) {
  const [canRetry, setCanRetry] = useState(false);
  const path = window.location.pathname;
  const isHomePage = path === '/';
  const isBusinessRoute = /^\/s\/[^/]+(?:\/.*)?$/.test(path);

  useEffect(() => {
    if (!isHomePage) return;
    const timer = window.setTimeout(() => setCanRetry(true), 10_000);
    return () => window.clearTimeout(timer);
  }, [isHomePage]);

  if (!isHomePage && !isBusinessRoute) return null;

  return (
    <div className={`boot-screen${isBusinessRoute ? ' boot-screen--business' : ''}${overlay ? ' boot-screen--overlay' : ''}`} role="status" aria-live="polite" aria-label={isBusinessRoute ? 'Загрузка страницы бизнеса' : 'Загрузка Renvio'}>
      <div className="boot-content">
        <div className="boot-loader" aria-hidden="true" />
        <p className="boot-title">{isBusinessRoute ? 'Открываем страницу студии' : 'Открываем Renvio'}</p>
        <p className="boot-copy">{isBusinessRoute ? 'Загружаем оформление и главное фото' : 'Подготавливаем страницу и ваши данные'}</p>
        <div className="boot-track" aria-hidden="true"><span /></div>
        {canRetry && <button className="boot-retry" type="button" onClick={() => window.location.reload()}>Обновить страницу</button>}
      </div>
    </div>
  );
}
