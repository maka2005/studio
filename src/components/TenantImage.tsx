import { useEffect, useState } from 'react';
import type { ImgHTMLAttributes } from 'react';

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'srcSet'> & {
  src: string;
  alt: string;
  width: number;
  height: number;
  /** Media condition for srcset, for example "(max-width: 600px) 100vw, 320px". */
  sizes?: string;
  /** Above-the-fold images skip lazy loading. */
  priority?: boolean;
  /** Crop to the displayed frame, matching CSS object-fit: cover. */
  fit?: 'cover' | 'contain';
};

/** Supabase public storage supports on-the-fly resizing; browsers get WebP automatically. */
function renderUrl(src: string, width: number, height: number, fit: 'cover' | 'contain'): string | null {
  if (!/^https?:\/\//i.test(src) || !src.includes('/storage/v1/object/public/')) return null;
  try {
    const url = new URL(src);
    url.pathname = url.pathname.replace('/storage/v1/object/public/', '/storage/v1/render/image/public/');
    const targetWidth = Math.min(2500, Math.max(1, Math.round(width)));
    url.searchParams.set('width', String(targetWidth));
    if (fit === 'cover') {
      const targetHeight = Math.min(2500, Math.max(1, Math.round(height * targetWidth / Math.max(width, 1))));
      url.searchParams.set('height', String(targetHeight));
    }
    url.searchParams.set('quality', '80');
    url.searchParams.set('resize', fit);
    return url.toString();
  } catch {
    return null;
  }
}

const FALLBACK_IMAGE = '/servio-default.svg';

export function TenantImage({ src, alt, width, height, sizes = '100vw', priority = false, fit = 'contain', className, style, onError, ...rest }: Props) {
  // 0 — оптимизированный URL, 1 — оригинал из storage, 2 — заглушка.
  const [stage, setStage] = useState(0);
  useEffect(() => setStage(0), [src, width]);

  const rendered = renderUrl(src, width, height, fit);
  const srcSet = stage === 0
    ? [...new Set([width, width * 2, width * 3].map((w) => Math.min(2500, Math.round(w))))]
        .map((w) => {
          const url = renderUrl(src, w, height * w / Math.max(width, 1), fit);
          return url ? `${url} ${w}w` : '';
        })
        .filter(Boolean)
        .join(', ')
    : '';

  const handleError: NonNullable<Props['onError']> = (event) => {
    if (stage === 0) setStage(rendered ? 1 : 2);
    else if (stage === 1) setStage(2);
    onError?.(event);
  };

  return (
    <picture style={{ display: 'contents' }}>
      {srcSet && <source type="image/webp" srcSet={srcSet} sizes={sizes} />}
      <img
        {...rest}
        key={stage}
        src={stage === 2 ? FALLBACK_IMAGE : src}
        alt={alt}
        width={width}
        height={height}
        className={className}
        style={style}
        loading={priority ? 'eager' : 'lazy'}
        decoding="async"
        onError={handleError}
      />
    </picture>
  );
}
