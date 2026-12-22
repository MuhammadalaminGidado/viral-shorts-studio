import { Film, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

interface MediaFallbackImageProps {
  src?: string;
  alt: string;
  className?: string;
  fallbackLabel?: string;
  isLoading?: boolean;
  loadingLabel?: string;
}

const POSITION_RE = /\b(absolute|fixed|relative|sticky)\b/;

export function MediaFallbackImage({
  src,
  alt,
  className = '',
  fallbackLabel,
  isLoading = false,
  loadingLabel,
}: MediaFallbackImageProps) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>(
    src ? 'loading' : 'error'
  );

  useEffect(() => {
    if (!src) {
      setStatus('error');
      return;
    }
    const el = imgRef.current;
    if (el && el.complete && el.getAttribute('src') === src) {
      setStatus(el.naturalWidth > 0 ? 'loaded' : 'error');
      return;
    }
    setStatus('loading');
  }, [src]);

  const wrapperPosition = POSITION_RE.test(className) ? '' : 'relative ';
  const showSpinner = isLoading || (Boolean(src) && status === 'loading');

  if (!src && !isLoading) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-zinc-900 text-zinc-500 border border-zinc-800 ${className}`}
        role="img"
        aria-label={alt}
      >
        <Film className="h-5 w-5 text-zinc-600 mb-1" />
        {fallbackLabel ? (
          <span className="text-[11px] font-medium text-zinc-500 px-2 text-center truncate max-w-full">
            {fallbackLabel}
          </span>
        ) : null}
      </div>
    );
  }

  if (src && status === 'error' && !isLoading) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-zinc-900 text-zinc-500 border border-zinc-800 ${className}`}
        role="img"
        aria-label={alt}
      >
        <Film className="h-5 w-5 text-zinc-600 mb-1" />
        {fallbackLabel ? (
          <span className="text-[11px] font-medium text-zinc-500 px-2 text-center truncate max-w-full">
            {fallbackLabel}
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <div className={`${wrapperPosition}overflow-hidden bg-zinc-950 ${className}`}>
      {src ? (
        <img
          ref={imgRef}
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          onLoad={() => setStatus('loaded')}
          onError={() => setStatus('error')}
          className={`h-full w-full ${
            className.includes('object-contain') ? 'object-contain' : 'object-cover'
          } transition-opacity duration-200 ${
            status === 'loaded' && !isLoading ? 'opacity-100' : 'opacity-0'
          }`}
        />
      ) : null}

      {showSpinner ? (
        <div
          data-testid="media-loading-overlay"
          aria-busy="true"
          className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-zinc-900/90 animate-pulse"
        >
          <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
          {loadingLabel ? (
            <span className="text-[11px] font-medium text-zinc-300 px-2 text-center truncate max-w-full">
              {loadingLabel}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
