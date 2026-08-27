"use client";

import {
  LayoutGrid,
  List,
  RectangleHorizontal,
  RectangleVertical,
  SlidersHorizontal,
  Square,
} from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type {
  BoardAppearance,
  BoardLayout,
  CardAspect,
  CardSize,
  ThumbnailScale,
  TitleLines,
} from "@/lib/board-appearance";

/**
 * How the board is drawn, as a panel of settings.
 *
 * Every row here changes something real and takes effect immediately, so there
 * is no apply button and nothing to undo. Flattening folders sits with the rest
 * because that is where a person looks for it, even though it is the one
 * setting that travels in the URL rather than with the person.
 */
export function AppearanceMenu({
  appearance,
  onChange,
  flattenFolders,
  onFlattenChange,
  /** Hidden where there are no folders to flatten. */
  canFlatten,
}: {
  appearance: BoardAppearance;
  onChange: (next: Partial<BoardAppearance>) => void;
  flattenFolders: boolean;
  onFlattenChange: (next: boolean) => void;
  canFlatten: boolean;
}) {
  return (
    <Popover>
      <PopoverTrigger className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        <SlidersHorizontal className="size-4" aria-hidden />
        Hiển thị
      </PopoverTrigger>

      <PopoverContent align="start" className="w-72 p-3">
        <div className="flex flex-col gap-3">
          <Row label="Bố cục">
            <Segmented
              value={appearance.layout}
              onChange={(layout: BoardLayout) => onChange({ layout })}
              options={[
                { value: "grid", label: "Lưới", icon: LayoutGrid },
                { value: "list", label: "Danh sách", icon: List },
              ]}
            />
          </Row>

          <Row label="Cỡ thẻ">
            <Segmented
              value={appearance.cardSize}
              onChange={(cardSize: CardSize) => onChange({ cardSize })}
              options={[
                { value: "s", label: "Nhỏ", text: "S" },
                { value: "m", label: "Vừa", text: "M" },
                { value: "l", label: "Lớn", text: "L" },
              ]}
            />
          </Row>

          {appearance.layout === "grid" ? (
            <Row label="Tỉ lệ khung">
              <Segmented
                value={appearance.aspect}
                onChange={(aspect: CardAspect) => onChange({ aspect })}
                options={[
                  { value: "wide", label: "Ngang", icon: RectangleHorizontal },
                  { value: "square", label: "Vuông", icon: Square },
                  { value: "portrait", label: "Dọc", icon: RectangleVertical },
                ]}
              />
            </Row>
          ) : null}

          <Row label="Cách vừa ảnh">
            <Select
              value={appearance.scale}
              onValueChange={(scale) => onChange({ scale: scale as ThumbnailScale })}
            >
              <SelectTrigger size="sm" className="w-24" aria-label="Cách vừa ảnh">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="fit">Vừa khung</SelectItem>
                <SelectItem value="fill">Lấp đầy</SelectItem>
              </SelectContent>
            </Select>
          </Row>

          <Row label="Hiện thông tin thẻ" htmlFor="appearance-info">
            <Switch
              id="appearance-info"
              checked={appearance.showInfo}
              onCheckedChange={(showInfo) => onChange({ showInfo })}
            />
          </Row>

          {appearance.showInfo ? (
            <Row label="Tiêu đề">
              <Select
                value={String(appearance.titleLines)}
                onValueChange={(lines) => onChange({ titleLines: Number(lines) as TitleLines })}
              >
                <SelectTrigger size="sm" className="w-24" aria-label="Tiêu đề">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">1 dòng</SelectItem>
                  <SelectItem value="2">2 dòng</SelectItem>
                </SelectContent>
              </Select>
            </Row>
          ) : null}

          {canFlatten ? (
            <Row
              label="Gộp phẳng thư mục"
              htmlFor="appearance-flatten"
              hint="Hiện mọi thứ trong dự án cùng lúc"
            >
              <Switch
                id="appearance-flatten"
                checked={flattenFolders}
                onCheckedChange={onFlattenChange}
              />
            </Row>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Row({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-3">
      <div className="min-w-0">
        <Label htmlFor={htmlFor} className="text-sm font-normal">
          {label}
        </Label>
        {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </div>
  );
}

/** A row of mutually exclusive choices, one of which is always on. */
function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (next: T) => void;
  options: Array<{
    value: T;
    label: string;
    icon?: React.ComponentType<{ className?: string }>;
    text?: string;
  }>;
}) {
  return (
    <div role="radiogroup" className="flex shrink-0 gap-0.5 rounded-md bg-panel p-0.5">
      {options.map((option) => {
        const Icon = option.icon;
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={option.label}
            onClick={() => onChange(option.value)}
            className={cn(
              "flex size-7 items-center justify-center rounded text-xs font-medium transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              selected
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {Icon ? <Icon className="size-4" /> : option.text}
          </button>
        );
      })}
    </div>
  );
}
