import './ScreenshotFrame.scss';
import { FeaturePreview } from '../features/FeaturePreview';

interface ScreenshotFrameProps {
  label: string;
  featureId: string;
  src?: string;
  ratio?: string;
}

/** Product-like preview used instead of an empty wireframe or real customer data. */
export function ScreenshotFrame({ label, featureId, src, ratio = '16 / 10' }: ScreenshotFrameProps) {
  return (
    <figure className="shot" style={{ aspectRatio: ratio }}>
      <div className="shot__bar" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      {src ? (
        <img src={src} alt={label} loading="lazy" />
      ) : (
        <FeaturePreview featureId={featureId} label={label} />
      )}
    </figure>
  );
}
