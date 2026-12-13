import { Film } from 'lucide-react'
import { useState } from 'react'
import { tmdbImageUrl } from '../../lib/format'

interface PosterProps {
  path?: string | null
  size?: 'w92' | 'w185' | 'w342' | 'w500'
  alt?: string
  priority?: boolean
  className?: string
}

export function Poster({
  path,
  size = 'w342',
  alt = '',
  priority = false,
  className = '',
}: PosterProps) {
  const [failed, setFailed] = useState(false)
  const src = failed ? null : tmdbImageUrl(path, size)
  const src185 = tmdbImageUrl(path, 'w185')
  const src342 = tmdbImageUrl(path, 'w342')
  const src500 = tmdbImageUrl(path, 'w500')

  const srcSet =
    size === 'w342' && src185 && src342 && src500
      ? `${src185} 185w, ${src342} 342w, ${src500} 500w`
      : undefined

  return (
    <div
      className={`relative grid aspect-[2/3] w-full place-items-center overflow-hidden bg-gradient-to-br from-[#211d15] via-[#151821] to-[#0f1117] ${className}`}
    >
      <Film className="h-6 w-6 text-accent/40" aria-hidden="true" />
      {src ? (
        <img
          src={src}
          srcSet={srcSet}
          sizes={
            srcSet ? '(max-width: 640px) 45vw, (max-width: 1024px) 24vw, 18vw' : undefined
          }
          alt={alt}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          fetchPriority={priority ? 'high' : 'auto'}
          onError={() => setFailed(true)}
          className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
        />
      ) : null}
    </div>
  )
}
