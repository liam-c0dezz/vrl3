// TypeScript port of design-tokens/document-theme.mjs (DocumentTheme v1).
// document-theme.json here is a copy written by `node design-tokens/sync.mjs`;
// edit design-tokens/document-theme.json, never this copy.
import spec from "./document-theme.json";

export type DocumentTemplate = "classic" | "modern" | "minimal";
export type DocumentFont = "system" | "rounded" | "serif";
export type DocumentDensity = "comfortable" | "compact";
export type DocumentLogoSize = "small" | "medium" | "large";
export type DocumentShowKey = "logo" | "businessContact" | "paymentTerms" | "notes" | "footer";

export type DocumentTheme = {
  version: 1;
  template: DocumentTemplate;
  brandColor: string;
  accentColor: string;
  font: DocumentFont;
  density: DocumentDensity;
  logoId: string | null;
  logoSize: DocumentLogoSize;
  show: Record<DocumentShowKey, boolean>;
  footerText: string;
};

export type DocumentAppearance = {
  businessName?: string;
  accent?: string;
  theme?: Partial<DocumentTheme> | null;
};

const HEX = /^#[0-9a-f]{6}$/i;
const UUID = new RegExp(spec.allowed.logoIdPattern);
const derived = spec.derived;

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function pick<T extends string>(value: unknown, list: readonly string[], fallback: T): T {
  return typeof value === "string" && list.includes(value) ? (value as T) : fallback;
}

export function normalizeColor(value: unknown, fallback: string): string {
  return typeof value === "string" && HEX.test(value.trim()) ? value.trim().toUpperCase() : fallback;
}

export function normalizeTheme(raw: unknown): DocumentTheme {
  const t = isObject(raw) ? raw : {};
  const show = isObject(t.show) ? t.show : {};
  const footer = typeof t.footerText === "string" ? t.footerText : "";
  const D = spec.defaults;
  return {
    version: 1,
    template: pick<DocumentTemplate>(t.template, spec.allowed.template, D.template as DocumentTemplate),
    brandColor: normalizeColor(t.brandColor, D.brandColor),
    accentColor: normalizeColor(t.accentColor, D.accentColor),
    font: pick<DocumentFont>(t.font, spec.allowed.font, D.font as DocumentFont),
    density: pick<DocumentDensity>(t.density, spec.allowed.density, D.density as DocumentDensity),
    logoId: typeof t.logoId === "string" && UUID.test(t.logoId) ? t.logoId.toLowerCase() : null,
    logoSize: pick<DocumentLogoSize>(t.logoSize, spec.allowed.logoSize, D.logoSize as DocumentLogoSize),
    show: Object.fromEntries(
      spec.allowed.showKeys.map((key) => [key, typeof show[key] === "boolean" ? show[key] : true]),
    ) as Record<DocumentShowKey, boolean>,
    footerText: Array.from(footer).slice(0, spec.allowed.footerTextMax).join(""),
  };
}

export function resolveTheme(appearance: DocumentAppearance | null | undefined, businessDefault: unknown): DocumentTheme {
  const a = isObject(appearance) ? appearance : {};
  if (isObject(a.theme)) return normalizeTheme(a.theme);
  const base = normalizeTheme(businessDefault);
  const legacy = typeof a.accent === "string"
    ? (spec.legacyAccents as Record<string, string>)[a.accent]
    : undefined;
  return legacy ? { ...base, brandColor: legacy } : base;
}

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export function contrastInk(hex: string): string {
  const color = normalizeColor(hex, spec.defaults.brandColor);
  return contrastRatio(derived.inkLight, color) >= derived.inkThreshold ? derived.inkLight : derived.inkDark;
}

export function overWhite(hex: string, alpha: number): string {
  return "#" + rgb(hex)
    .map((v) => Math.round(v * alpha + 255 * (1 - alpha)).toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

export function themeToCssVars(raw: unknown): Record<string, string> {
  const t = normalizeTheme(raw);
  return {
    "--doc-brand": t.brandColor,
    "--doc-brand-ink": contrastInk(t.brandColor),
    "--doc-accent": t.accentColor,
    "--doc-brand-tint": overWhite(t.brandColor, derived.tintAlpha),
    "--doc-brand-line": overWhite(t.brandColor, derived.lineAlpha),
    "--doc-font": derived.fontStacks[t.font],
    "--doc-radius": `${derived.radius[t.template]}px`,
    "--doc-space": String(derived.spacing[t.density]),
    "--doc-logo-h": `${derived.logoHeight[t.logoSize]}px`,
  };
}

export const legacyAccents = spec.legacyAccents as Record<string, string>;
