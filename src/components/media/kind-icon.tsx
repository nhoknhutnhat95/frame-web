import { AudioLines, Film, FileText, Image as ImageIcon, type LucideIcon } from "lucide-react";
import type { MediaKind } from "@/lib/media-kind";

/**
 * The icon that stands for each kind of file.
 *
 * Shared rather than declared beside each use: a card, a file picker and a
 * menu showing three different pictures for the same audio file is the kind of
 * drift nobody notices until all three are on screen at once.
 */
export const KIND_ICON: Record<MediaKind, LucideIcon> = {
  video: Film,
  audio: AudioLines,
  image: ImageIcon,
  script: FileText,
};
