import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { EstimateDocumentContent, type PortalEstimate } from "../app/EstimatePortal";

const fixture: PortalEstimate = {
  estimate: {
    id: "estimate", number: "EST-100", title: "Carpet replacement", status: "Draft",
    issued_at: "2026-10-21", subtotal: 2014.96, markup_percent: 0,
    markup_amount: 0, total: 2014.96, exclusions: [], payment_terms: "Due on completion",
    work_plan: [{ id: "prepare", title: "Prepare for work", steps: ["Protect adjacent surfaces."] }],
    notes: "Confirm access before starting.", appearance: { accent: "green", businessName: "Northside Builders" },
  },
  project: { id: "project", number: "PRJ-100", title: "Carpet replacement", address: "" },
  client: { name: "Taylor", company: "" }, business: { name: "Original business" },
  share: { status: "sent", expires_at: "2026-11-21" },
};

test("renders the PDF hierarchy and saved business name", () => {
  const html = renderToStaticMarkup(<EstimateDocumentContent estimate={fixture} token="" />);
  assert.match(html, /Northside Builders/);
  assert.doesNotMatch(html, /Original business/);
  assert.match(html, /\$2,014\.96/);
  assert.match(html, /Project plan/);
  assert.match(html, /Prepare for work/);
  assert.match(html, /Protect adjacent surfaces/);
  assert.match(html, /Confirm access before starting/);
  assert.match(html, /Payment terms/);
  assert.doesNotMatch(html, /Secure estimate|Estimate summary|status-pill/);
});

test("legacy estimates use the business name and safely escape text", () => {
  const legacy = { ...fixture, estimate: { ...fixture.estimate, appearance: undefined }, business: { name: "<script>unsafe</script>" } };
  const html = renderToStaticMarkup(<EstimateDocumentContent estimate={legacy} token="" />);
  assert.match(html, /&lt;script&gt;unsafe&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>unsafe/);
});

test("legacy snapshots without a theme keep the original accent", () => {
  const legacy = { ...fixture, estimate: { ...fixture.estimate, appearance: undefined } };
  const html = renderToStaticMarkup(<EstimateDocumentContent estimate={legacy} token="" />);
  assert.match(html, /class="doc doc--classic"/);
  assert.match(html, /--doc-brand:#285C9B/);
  assert.match(html, /--doc-accent:#285C9B/);
  assert.doesNotMatch(html, /class="doc-logo"|business-contact|doc-footer/);
  const green = renderToStaticMarkup(<EstimateDocumentContent estimate={fixture} token="" />);
  assert.match(green, /--doc-brand:#287052/);
});

test("a frozen theme sets template, font, colors, logo, contact and footer", () => {
  const themed: PortalEstimate = {
    ...fixture,
    estimate: {
      ...fixture.estimate,
      theme: {
        template: "modern", brandColor: "#5b3a8e", accentColor: "#8E6CC9", font: "serif",
        density: "compact", logoSize: "large", logoId: "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
        footerText: "Licensed and insured. Thank you!",
      },
    },
    business: { name: "Original business", phone: "555-0100", email: "hi@northside.example", website: "", license_number: "LIC-42" },
    logo: { available: true },
  };
  const html = renderToStaticMarkup(<EstimateDocumentContent estimate={themed} token="" />);
  assert.match(html, /class="doc doc--modern"/);
  assert.match(html, /data-density="compact"/);
  assert.match(html, /data-font="serif"/);
  assert.match(html, /--doc-brand:#5B3A8E/);
  assert.match(html, /--doc-brand-ink:#FFFFFF/);
  assert.match(html, /--doc-logo-h:72px/);
  assert.match(html, /--doc-radius:10px/);
  assert.match(html, /class="doc-logo"/);
  assert.match(html, /555-0100 · hi@northside\.example · Lic\. LIC-42/);
  assert.match(html, /Licensed and insured\. Thank you!/);
});

test("show toggles hide notes, payment terms, logo, contact and footer", () => {
  const hidden: PortalEstimate = {
    ...fixture,
    estimate: {
      ...fixture.estimate,
      theme: { footerText: "Footer", show: { notes: false, paymentTerms: false, logo: false, businessContact: false, footer: false } },
    },
    business: { name: "Original business", phone: "555-0100" },
    logo: { available: true },
  };
  const html = renderToStaticMarkup(<EstimateDocumentContent estimate={hidden} token="" />);
  assert.doesNotMatch(html, /Confirm access before starting/);
  assert.doesNotMatch(html, /Payment terms/);
  assert.doesNotMatch(html, /class="doc-logo"|555-0100|Footer</);
  assert.match(html, /Project plan/);
});

test("unknown theme values fall back to defaults", () => {
  const odd = { ...fixture, estimate: { ...fixture.estimate, theme: { template: "fancy", brandColor: "red" } as never } };
  const html = renderToStaticMarkup(<EstimateDocumentContent estimate={odd} token="" />);
  assert.match(html, /doc doc--classic/);
  assert.match(html, /--doc-brand:#1D5297/);
});
