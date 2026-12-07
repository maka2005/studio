import { useEffect, useState } from 'react';

export function BootstrapLoading() {
  const [canRetry, setCanRetry] = useState(false);
  const isHomePage = window.location.pathname === '/';

  useEffect(() => {
    if (!isHomePage) return;
    const timer = window.setTimeout(() => setCanRetry(true), 10_000);
    return () => window.clearTimeout(timer);
  }, [isHomePage]);

  if (!isHomePage) return null;

  return (
    <main className="boot-screen" role="status" aria-live="polite" aria-label="Загрузка Renvio">
      <div className="boot-brand"><img src="/favicon.svg" alt="" /><span>renvio</span></div>
      <div className="boot-content">
        <div className="boot-loader" aria-hidden="true" />
        <p className="boot-title">Открываем Renvio</p>
        <p className="boot-copy">Подготавливаем страницу и ваши данные</p>
        <div className="boot-track" aria-hidden="true"><span /></div>
        {canRetry && <button className="boot-retry" type="button" onClick={() => window.location.reload()}>Обновить страницу</button>}
      </div>
    </main>
  );
}
