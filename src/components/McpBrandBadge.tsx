import {
  Box,
  Cpu,
  Film,
  GitBranch,
  Layers,
  MessageSquare,
  Plug,
  Sparkles,
} from 'lucide-react';
import {
  resolveMcpBrand,
  resolveMcpBrandById,
  type McpBrandProfile,
} from '../lib/mcpBrandRegistry';
import type { McpServerProfile } from '../types/pi';

interface McpBrandBadgeProps {
  server?: Pick<McpServerProfile, 'name' | 'serverUrl' | 'command' | 'lastServerInfo'>;
  brandId?: string;
  label?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  showLabel?: boolean;
  className?: string;
}

function BrandGlyph({
  brand,
  className,
}: {
  brand: McpBrandProfile;
  className: string;
}) {
  switch (brand.iconKind) {
    case 'manto':
      return (
        <svg
          viewBox="0 0 24 24"
          className={className}
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M4 18V6.5c0-.6.7-.9 1.1-.5L12 12.8 18.9 6c.4-.4 1.1-.1 1.1.5V18"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="5" r="1.8" fill="currentColor" />
        </svg>
      );
    case 'gflow':
      return (
        <svg
          viewBox="0 0 24 24"
          className={className}
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M4 14c2.8-5.5 6.2-5.5 8 0s5.2 5.5 8 0"
            stroke="currentColor"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          <circle cx="8" cy="7.5" r="1.8" fill="currentColor" />
          <circle cx="16.5" cy="16.5" r="1.8" fill="currentColor" />
        </svg>
      );
    case 'huggingface':
      return <Sparkles className={className} aria-hidden="true" />;
    case 'runway':
    case 'luma':
    case 'kling':
      return <Film className={className} aria-hidden="true" />;
    case 'figma':
    case 'notion':
      return <Layers className={className} aria-hidden="true" />;
    case 'github':
      return <GitBranch className={className} aria-hidden="true" />;
    case 'slack':
      return <MessageSquare className={className} aria-hidden="true" />;
    case 'comfyui':
      return <Cpu className={className} aria-hidden="true" />;
    case 'blender':
      return <Box className={className} aria-hidden="true" />;
    default:
      return <Plug className={className} aria-hidden="true" />;
  }
}

const SIZE_STYLES = {
  xs: { box: 'h-4 w-4 rounded', icon: 'h-2.5 w-2.5', text: 'text-[10px]' },
  sm: { box: 'h-5 w-5 rounded-md', icon: 'h-3 w-3', text: 'text-[11px]' },
  md: { box: 'h-7 w-7 rounded-lg', icon: 'h-3.5 w-3.5', text: 'text-xs' },
  lg: { box: 'h-9 w-9 rounded-xl', icon: 'h-4.5 w-4.5', text: 'text-sm' },
} as const;

export function McpBrandBadge({
  server,
  brandId,
  label,
  size = 'sm',
  showLabel = false,
  className = '',
}: McpBrandBadgeProps) {
  const brand = server
    ? resolveMcpBrand(server)
    : resolveMcpBrandById(brandId, label);
  const sz = SIZE_STYLES[size];

  return (
    <span className={`inline-flex items-center gap-1.5 shrink-0 ${className}`}>
      <span
        title={brand.displayName}
        className={`inline-flex items-center justify-center border ${sz.box} ${brand.badgeBgClass} ${brand.badgeBorderClass} ${brand.badgeTextClass}`}
      >
        <BrandGlyph brand={brand} className={sz.icon} />
      </span>
      {showLabel && (
        <span className={`font-semibold ${sz.text} ${brand.badgeTextClass}`}>
          {label || brand.displayName}
        </span>
      )}
    </span>
  );
}
