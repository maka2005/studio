import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router-dom';
import { Layout } from './components/layout/Layout';
import { HomePage } from './pages/HomePage';
import './styles/globals.scss';

const FeaturesPage = lazy(() => import('./pages/FeaturesPage').then((m) => ({ default: m.FeaturesPage })));
const PricingPage = lazy(() => import('./pages/PricingPage').then((m) => ({ default: m.PricingPage })));
const ContactPage = lazy(() => import('./pages/ContactPage').then((m) => ({ default: m.ContactPage })));
const PrivacyPage = lazy(() => import('./pages/PrivacyPage').then((m) => ({ default: m.PrivacyPage })));
const OfferPage = lazy(() => import('./pages/OfferPage').then((m) => ({ default: m.OfferPage })));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage })));

function PageLoading() {
  return (
    <section className="route-loading container" role="status" aria-label="Загружается страница">
      <span className="route-loading__message"><i aria-hidden="true" />Открываем страницу</span>
      <div className="route-loading__intro" aria-hidden="true">
        <span className="route-loading__bar route-loading__bar--eyebrow" />
        <span className="route-loading__bar route-loading__bar--title" />
        <span className="route-loading__bar route-loading__bar--copy" />
      </div>
      <div className="route-loading__cards" aria-hidden="true">
        <span /><span /><span />
      </div>
    </section>
  );
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/features" element={<Suspense fallback={<PageLoading />}><FeaturesPage /></Suspense>} />
        <Route path="/pricing" element={<Suspense fallback={<PageLoading />}><PricingPage /></Suspense>} />
        <Route path="/contact" element={<Suspense fallback={<PageLoading />}><ContactPage /></Suspense>} />
        <Route path="/privacy" element={<Suspense fallback={<PageLoading />}><PrivacyPage /></Suspense>} />
        <Route path="/offer" element={<Suspense fallback={<PageLoading />}><OfferPage /></Suspense>} />
        <Route path="*" element={<Suspense fallback={<PageLoading />}><NotFoundPage /></Suspense>} />
      </Route>
    </Routes>
  );
}
