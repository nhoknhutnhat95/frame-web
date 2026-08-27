import { AudioLines, Film, FileText, Image as ImageIcon, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { MediaKind } from "@/lib/media-kind";

/**
 * What each kind of file looks like on screen.
 *
 * Icon, name and colour together, rather than declared beside each use: a card,
 * a file picker and a menu showing three different pictures for the same audio
 * file is the kind of drift nobody notices until all three are on screen at
 * once.
 */
export const KIND_ICON: Record<MediaKind, LucideIcon> = {
  video: Film,
  audio: AudioLines,
  image: ImageIcon,
  script: FileText,
};

export const KIND_LABEL: Record<MediaKind, string> = {
  video: "Video",
  audio: "Âm thanh",
  image: "Hình ảnh",
  script: "Kịch bản",
};

/**
 * The chart tokens, which are the theme's set for telling categories apart and
 * already follow light and dark. A raw palette colour would look right in one
 * theme and wrong in the other.
 */
const KIND_COLOUR: Record<MediaKind, string> = {
  video: "text-chart-1",
  audio: "text-chart-2",
  image: "text-chart-3",
  script: "text-chart-4",
};

/**
 * The kind, said in words on the thumbnail.
 *
 * A still frame and a photograph are the same picture to look at, so a poster
 * alone cannot answer "is this the cut or a reference image" — which is exactly
 * what you need to know before opening it. The icon carries it at a glance and
 * the word carries it for anyone the colour does not reach.
 */
export function KindTag({ kind, className }: { kind: MediaKind; className?: string }) {
  const Icon = KIND_ICON[kind];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded bg-background/85 px-1.5 py-0.5",
        "text-[10px] leading-none font-medium backdrop-blur-sm",
        KIND_COLOUR[kind],
        className,
      )}
    >
      <Icon className="size-3" aria-hidden />
      {KIND_LABEL[kind]}
    </span>
  );
}
