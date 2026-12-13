// EasyBid DocumentTheme v1: shared normalization and derived tokens.
// Source of truth: ./document-theme.json. The iOS app mirrors it in
// Core/DesignSystem/DocumentTheme.swift (checked by sync.mjs --check), and the
// estimate portal uses the TypeScript port in estimate-portal/app/documentTheme.ts.
//
// The block between BEGIN CORE and END CORE has no imports and no exports so the
// web dashboard build (docs/previews/src/build-dashboard.py) can inline it.
import spec from "./document-theme.json" with { type: "json" };

// BEGIN CORE
function createDocumentTheme(spec) {
  const D = spec.defaults;
  const A = spec.allowed;
  const X = spec.derived;
  const HEX = /^#[0-9a-f]{6}$/i;
  const UUID = new RegExp(A.logoIdPattern);
  const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const pick = (value, list, fallback) => (list.includes(value) ? value : fallback);

  function normalizeColor(value, fallback) {
    return typeof value === "string" && HEX.test(value.trim()) ? value.trim().toUpperCase() : fallback;
  }

  // Unknown or invalid fields fall back to defaults; missing show keys are true. Never throws.
  function normalizeTheme(raw) {
    const t = isObject(raw) ? raw : {};
    const show = isObject(t.show) ? t.show : {};
    const footer = typeof t.footerText === "string" ? t.footerText : "";
    return {
      version: 1,
      template: pick(t.template, A.template, D.template),
      brandColor: normalizeColor(t.brandColor, D.brandColor),
      accentColor: normalizeColor(t.accentColor, D.accentColor),
      font: pick(t.font, A.font, D.font),
      density: pick(t.density, A.density, D.density),
      logoId: typeof t.logoId === "string" && UUID.test(t.logoId) ? t.logoId.toLowerCase() : null,
      logoSize: pick(t.logoSize, A.logoSize, D.logoSize),
      show: Object.fromEntries(A.showKeys.map((k) => [k, typeof show[k] === "boolean" ? show[k] : true])),
      footerText: Array.from(footer).slice(0, A.footerTextMax).join(""),
    };
  }

  // Same rules as public.document_theme_is_valid in the database: every key is
  // optional and unknown keys are allowed, but known keys must hold valid values.
  function isValidTheme(raw) {
    if (!isObject(raw)) return false;
    const has = (k) => Object.prototype.hasOwnProperty.call(raw, k);
    if (has("version") && raw.version !== 1) return false;
    for (const k of ["template", "font", "density", "logoSize"]) {
      if (has(k) && !A[k].includes(raw[k])) return false;
    }
    for (const k of ["brandColor", "accentColor"]) {
      if (has(k) && !(typeof raw[k] === "string" && HEX.test(raw[k]))) return false;
    }
    if (has("logoId") && raw.logoId !== null && !(typeof raw.logoId === "string" && UUID.test(raw.logoId))) return false;
    if (has("footerText") && !(typeof raw.footerText === "string" && Array.from(raw.footerText).length <= A.footerTextMax)) return false;
    if (has("show")) {
      if (!isObject(raw.show)) return false;
      for (const k of A.showKeys) if (k in raw.show && typeof raw.show[k] !== "boolean") return false;
    }
    return true;
  }

  // appearance: { businessName?, accent?: legacy, theme?: DocumentTheme }.
  // A frozen per-document theme wins; otherwise the business default, with the
  // legacy per-estimate accent (blue/black/gray/green) applied as the brand color.
  function resolveTheme(appearance, businessDefault) {
    const a = isObject(appearance) ? appearance : {};
    if (isObject(a.theme)) return normalizeTheme(a.theme);
    const base = normalizeTheme(businessDefault);
    const legacy = typeof a.accent === "string" ? spec.legacyAccents[a.accent] : undefined;
    return legacy ? { ...base, brandColor: legacy } : base;
  }

  function rgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function luminance(hex) {
    const c = rgb(hex).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrastRatio(a, b) {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  }
  // White text when it reaches WCAG AA (4.5:1) on the brand color, otherwise near-black.
  function contrastInk(hex) {
    const color = normalizeColor(hex, D.brandColor);
    return contrastRatio(X.inkLight, color) >= X.inkThreshold ? X.inkLight : X.inkDark;
  }
  // Color at the given alpha composited over white, as an opaque #RRGGBB.
  function overWhite(hex, alpha) {
    return "#" + rgb(hex)
      .map((v) => Math.round(v * alpha + 255 * (1 - alpha)).toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();
  }

  function deriveTokens(raw) {
    const t = normalizeTheme(raw);
    return {
      theme: t,
      brandInk: contrastInk(t.brandColor),
      brandTint: overWhite(t.brandColor, X.tintAlpha),
      brandLine: overWhite(t.brandColor, X.lineAlpha),
      radius: X.radius[t.template],
      space: X.spacing[t.density],
      logoHeight: X.logoHeight[t.logoSize],
      fontStack: X.fontStacks[t.font],
    };
  }

  function themeToCssVars(raw) {
    const k = deriveTokens(raw);
    return {
      "--doc-brand": k.theme.brandColor,
      "--doc-brand-ink": k.brandInk,
      "--doc-accent": k.theme.accentColor,
      "--doc-brand-tint": k.brandTint,
      "--doc-brand-line": k.brandLine,
      "--doc-font": k.fontStack,
      "--doc-radius": k.radius + "px",
      "--doc-space": String(k.space),
      "--doc-logo-h": k.logoHeight + "px",
    };
  }

  function themeStyleText(raw) {
    return Object.entries(themeToCssVars(raw)).map(([k, v]) => `${k}:${v}`).join(";");
  }

  function themeClassName(raw) {
    return "doc doc--" + normalizeTheme(raw).template;
  }

  function presetFor(raw) {
    const t = normalizeTheme(raw);
    return spec.presets.find((p) => p.brand === t.brandColor && p.accent === t.accentColor) || null;
  }

  return {
    spec, defaults: D, presets: spec.presets, legacyAccents: spec.legacyAccents,
    normalizeColor, normalizeTheme, isValidTheme, resolveTheme,
    contrastRatio, contrastInk, overWhite, deriveTokens, themeToCssVars,
    themeStyleText, themeClassName, presetFor,
  };
}
// END CORE

export { createDocumentTheme, spec };
export const DocumentTheme = createDocumentTheme(spec);
export const {
  normalizeColor, normalizeTheme, isValidTheme, resolveTheme, contrastRatio, contrastInk,
  overWhite, deriveTokens, themeToCssVars, themeStyleText, themeClassName, presetFor,
} = DocumentTheme;
