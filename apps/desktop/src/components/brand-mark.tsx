import { cn } from '@/lib/utils'
import { useTheme } from '@/themes'

// Import the generated images so Vite fingerprints their URLs. The unversioned
// files still serve native consumers, but may be cached across WebApp upgrades.
import darkMark from '../../public/nous-girl-dark.png'
import lightMark from '../../public/nous-girl.png'

// scripts/generate_icons.py renders the light and dark SVG artwork with
// its own squircle and transparent corners. Only the display size is set here.
export function BrandMark({ className, ...props }: React.ComponentProps<'span'>) {
  const { renderedMode } = useTheme()
  const dark = renderedMode === 'dark'

  return (
    <span className={cn('inline-flex size-14 shrink-0 items-center justify-center', className)} {...props}>
      <img alt="" className="size-full object-contain" src={dark ? darkMark : lightMark} />
    </span>
  )
}
