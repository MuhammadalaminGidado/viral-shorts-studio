import { Film } from 'lucide-react';
import { useEffect, useState } from 'react';

interface MediaFallbackImageProps {
  src?: string;
  alt: string;
  className?: string;
  fallbackLabel?: string;
}

export function MediaFallbackImage({
  src,
  alt,
  className = '',
  fallbackLabel,
}: MediaFallbackImageProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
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
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
