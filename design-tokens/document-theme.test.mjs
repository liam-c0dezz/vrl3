import assert from "node:assert/strict";
import test from "node:test";
import spec from "./document-theme.json" with { type: "json" };
import {
  contrastInk, contrastRatio, deriveTokens, isValidTheme, normalizeTheme, presetFor,
  resolveTheme, themeClassName, themeStyleText, themeToCssVars,
} from "./document-theme.mjs";

const LOGO = "3F2504E0-4F89-11D3-9A0C-0305E82C3301";

test("JSON contract has the v1 defaults, presets and legacy map", () => {
  assert.equal(spec.defaults.version, 1);
  assert.equal(spec.defaults.template, "classic");
  assert.equal(spec.defaults.brandColor, "#1D5297");
  assert.equal(spec.defaults.accentColor, "#347FE5");
  assert.deepEqual(spec.presets.map((p) => p.id),
    ["easybid", "navy", "forest", "graphite", "terracotta", "plum", "teal", "slate"]);
  for (const p of spec.presets) {
    assert.match(p.brand, /^#[0-9A-F]{6}$/);
    assert.match(p.accent, /^#[0-9A-F]{6}$/);
  }
  assert.deepEqual(spec.legacyAccents, { blue: "#285C9B", black: "#202124", gray: "#60646C", green: "#287052" });
  assert.equal(spec.cssVars.length, 9);
});

test("normalizeTheme fills defaults and never throws", () => {
  for (const raw of [undefined, null, 42, "x", [], {}]) {
    assert.deepEqual(normalizeTheme(raw), spec.defaults);
  }
  const t = normalizeTheme({
    template: "modern", brandColor: "#b4532a", accentColor: "nope", font: "serif",
    density: "compact", logoId: LOGO, logoSize: "huge", show: { notes: false, logo: "yes" },
    footerText: "Thanks!", extra: { ignored: true },
  });
  assert.equal(t.template, "modern");
  assert.equal(t.brandColor, "#B4532A");
  assert.equal(t.accentColor, "#347FE5");
  assert.equal(t.font, "serif");
  assert.equal(t.density, "compact");
  assert.equal(t.logoId, LOGO.toLowerCase());
  assert.equal(t.logoSize, "medium");
  assert.deepEqual(t.show, { logo: true, businessContact: true, paymentTerms: true, notes: false, footer: true });
  assert.equal(t.footerText, "Thanks!");
  assert.equal("extra" in t, false);
  assert.equal(normalizeTheme({ footerText: "x".repeat(250) }).footerText.length, 200);
  assert.equal(normalizeTheme({ logoId: "not-a-uuid" }).logoId, null);
});

test("isValidTheme mirrors the database rules", () => {
  assert.equal(isValidTheme({}), true);
  assert.equal(isValidTheme({ unknown: 1 }), true);
  assert.equal(isValidTheme(spec.defaults), true);
  assert.equal(isValidTheme({ brandColor: "red" }), false);
  assert.equal(isValidTheme({ brandColor: "#1d5297" }), true);
  assert.equal(isValidTheme({ template: "fancy" }), false);
  assert.equal(isValidTheme({ version: 2 }), false);
  assert.equal(isValidTheme({ logoId: null }), true);
  assert.equal(isValidTheme({ logoId: "x" }), false);
  assert.equal(isValidTheme({ show: { notes: "no" } }), false);
  assert.equal(isValidTheme({ show: [] }), false);
  assert.equal(isValidTheme({ footerText: "x".repeat(201) }), false);
  assert.equal(isValidTheme([]), false);
});

test("resolveTheme prefers the document theme, then legacy accent, then business default", () => {
  const business = { brandColor: "#0F6E6E", template: "minimal" };
  assert.equal(resolveTheme({ theme: { brandColor: "#5B3A8E" } }, business).brandColor, "#5B3A8E");
  assert.equal(resolveTheme({ theme: { brandColor: "#5B3A8E" } }, business).template, "classic");
  const legacy = resolveTheme({ accent: "green", businessName: "X" }, business);
  assert.equal(legacy.brandColor, "#287052");
  assert.equal(legacy.template, "minimal");
  assert.equal(resolveTheme({ accent: "purple" }, business).brandColor, "#0F6E6E");
  assert.deepEqual(resolveTheme(undefined, undefined), spec.defaults);
});

test("brandInk uses WCAG contrast", () => {
  assert.ok(Math.abs(contrastRatio("#FFFFFF", "#000000") - 21) < 1e-9);
  assert.equal(contrastInk("#1D5297"), "#FFFFFF");
  assert.equal(contrastInk("#202124"), "#FFFFFF");
  assert.equal(contrastInk("#FFD60A"), "#17171A");
  assert.equal(contrastInk("#8A8D94"), "#17171A");
  // Every preset brand is dark enough for white header text.
  for (const p of spec.presets) assert.equal(contrastInk(p.brand), "#FFFFFF", p.id);
});

test("derived tokens and CSS variables", () => {
  const k = deriveTokens({ template: "modern", density: "compact", logoSize: "large", font: "rounded" });
  assert.equal(k.radius, 10);
  assert.equal(k.space, 0.82);
  assert.equal(k.logoHeight, 72);
  assert.match(k.fontStack, /ui-rounded/);
  assert.equal(k.brandTint, "#EDF1F7"); // #1D5297 at 8% over white
  assert.equal(k.brandLine, "#C9D5E6"); // #1D5297 at 24% over white
  const vars = themeToCssVars({});
  assert.deepEqual(Object.keys(vars), spec.cssVars);
  assert.equal(vars["--doc-radius"], "5px");
  assert.equal(vars["--doc-logo-h"], "52px");
  assert.equal(deriveTokens({ template: "minimal" }).radius, 0);
  assert.match(themeStyleText({}), /^--doc-brand:#1D5297;--doc-brand-ink:#FFFFFF;/);
  assert.equal(themeClassName({ template: "minimal" }), "doc doc--minimal");
  assert.equal(themeClassName({ template: "bogus" }), "doc doc--classic");
});

test("presetFor finds the matching preset", () => {
  assert.equal(presetFor({})?.id, "easybid");
  assert.equal(presetFor({ brandColor: "#287052", accentColor: "#3fa374" })?.id, "forest");
  assert.equal(presetFor({ brandColor: "#123456" }), null);
});
