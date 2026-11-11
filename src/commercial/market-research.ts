import { randomUUID } from "node:crypto";

export interface MarketResearchDb {
  exec(sql: string): unknown;
  prepare(sql: string): { run(...params: unknown[]): { changes: number }; all(...params: unknown[]): unknown[] };
}

export const MARKET_SOURCES = [
  { id: "lemonsqueezy-categories", name: "Lemon Squeezy Marketplace Categories", url: "https://docs.lemonsqueezy.com/help/marketplace/categories", observedAt: "2026-11-11", evidence: "Official marketplace taxonomy includes software, utilities, productivity, templates, video, courses and memberships.", strength: "platform-taxonomy" },
  { id: "lemonsqueezy-guidelines", name: "Lemon Squeezy Marketplace Guidelines", url: "https://docs.lemonsqueezy.com/help/marketplace/guidelines", observedAt: "2026-11-11", evidence: "Marketplace eligibility requires at least 3 store sales or USD 50 total sales; listings need category and tags. This is a useful validation gate, not proof of market-wide demand.", strength: "platform-rule" },
  { id: "gumroad-public-sample", name: "Gumroad public product dataset (Aug 2026)", url: "https://github.com/sujeito-operator/gumroad-market-data", observedAt: "2026-11-11", evidence: "Public sample reports 8,311 products and 4,532 sellers; rating absence and category-level differences show why listing counts must not be mistaken for sales.", strength: "third-party-observational" },
  { id: "gumroad-template-benchmark", name: "Public Gumroad template benchmark (Oct 2026)", url: "https://ceotudent.com/en/digital-product-price-benchmarks-2026-courses-templates-ebooks", observedAt: "2026-11-11", evidence: "A third-party snapshot of 1,155 template listings reports a USD 7 median among paid listings; listing prices are not transaction volume.", strength: "third-party-observational" },
  { id: "tiktok-live-policy", name: "TikTok Shop Creator and Content Policy (Oct 2026)", url: "https://seller-us.tiktok.com/university/essay?knowledge_id=7224606040442645", observedAt: "2026-11-11", evidence: "The US policy requires truthful, product-focused LIVE interaction and disallows AI/pre-recorded audio as a substitute for real-time interaction; AI-assisted scripts, translation and dubbing are allowed subject to disclosure and accuracy.", strength: "official-platform-policy" },
  { id: "shopee-live-guidelines", name: "Shopee Live Guidelines", url: "https://help.shopee.ph/portal/4/article/80973-Guidelines%20of%20Shopee%20Live", observedAt: "2026-11-11", evidence: "Guidelines emphasize visible host, active interaction, truthful product information and prohibit static/no-host streams.", strength: "official-platform-policy" },
  { id: "shopify-headless", name: "Shopify Headless Commerce", url: "https://shopify.dev/docs/storefronts/headless/overview", observedAt: "2026-11-11", evidence: "Storefront APIs expose catalog, cart, checkout and international pricing primitives for custom storefronts and other surfaces.", strength: "official-platform-documentation" },
  { id: "opentalking-local-avatar", name: "OpenTalking model/backend selection", url: "https://datascale-ai.github.io/opentalking/latest/en/model-support/selection/", observedAt: "2026-11-11", evidence: "Local avatar paths include Wav2Lip/QuickTalk for light validation and MuseTalk for higher-quality CUDA workflows; heavier models need isolated inference services.", strength: "technical-documentation" }
] as const;

const PRODUCT = {
  id: "flowkit-local-global",
  slug: "flowkit-local",
  name: "FlowKit Local — Automation Workflow Launch Kit",
  category: "software/productivity",
  format: "digital-kit",
  target: "independent creators, solo operators and small digital-product teams",
  promise: "Design, document and run repeatable content-to-customer workflows with reusable templates, checklists and local-first automation recipes.",
  components: ["workflow blueprints", "n8n-compatible workflow examples (import only after user review)", "content calendar and campaign tracker", "product launch checklist", "UTM and conversion tracking sheet", "multilingual landing-page copy framework", "short-video production shot lists", "local deployment and rollback guide"],
  excluded: ["tax, legal or accounting advice", "regulated investment or health claims", "automatic payments or external publication", "unverified sales promises"],
  pricing: { oneTime: { USD: 19, EUR: 19 }, subscription: { USD: 7, EUR: 7, interval: "month", includes: "monthly workflow packs and version updates" } },
  languages: ["es", "en", "pt-BR"],
  status: "concept-validation",
  approvalRequired: true
};

export function initializeMarketResearch(db: MarketResearchDb): void {
  db.exec(
    "CREATE TABLE IF NOT EXISTS terrackia_market_sources (id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, observed_at TEXT NOT NULL, evidence TEXT NOT NULL, strength TEXT NOT NULL);" +
    "CREATE TABLE IF NOT EXISTS terrackia_market_candidates (id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, category TEXT NOT NULL, metadata_json TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL);" +
    "CREATE TABLE IF NOT EXISTS terrackia_market_observations (id TEXT PRIMARY KEY, source_id TEXT NOT NULL, candidate_slug TEXT NOT NULL, observation TEXT NOT NULL, confidence TEXT NOT NULL, observed_at TEXT NOT NULL);" +
    "CREATE TABLE IF NOT EXISTS terrackia_locales (locale TEXT PRIMARY KEY, label TEXT NOT NULL, currency_defaults TEXT NOT NULL);"
  );
  const sourceInsert = db.prepare("INSERT OR IGNORE INTO terrackia_market_sources (id,name,url,observed_at,evidence,strength) VALUES (?,?,?,?,?,?)");
  for (const source of MARKET_SOURCES) sourceInsert.run(source.id, source.name, source.url, source.observedAt, source.evidence, source.strength);
  db.prepare("INSERT OR IGNORE INTO terrackia_market_candidates (id,slug,name,category,metadata_json,status,created_at) VALUES (?,?,?,?,?,?,?)")
    .run(PRODUCT.id, PRODUCT.slug, PRODUCT.name, PRODUCT.category, JSON.stringify(PRODUCT), PRODUCT.status, new Date().toISOString());
  const locales = [
    ["es", "Español", JSON.stringify(["USD", "EUR", "ARS"])],
    ["en", "English", JSON.stringify(["USD", "EUR"])],
    ["pt-BR", "Português (Brasil)", JSON.stringify(["USD", "EUR", "BRL"])]
  ];
  const localeInsert = db.prepare("INSERT OR IGNORE INTO terrackia_locales (locale,label,currency_defaults) VALUES (?,?,?)");
  for (const locale of locales) localeInsert.run(...locale);
  const observationInsert = db.prepare("INSERT OR IGNORE INTO terrackia_market_observations (id,source_id,candidate_slug,observation,confidence,observed_at) VALUES (?,?,?,?,?,?)");
  for (const source of MARKET_SOURCES) {
    const observation = source.id.includes("tiktok") || source.id.includes("shopee")
      ? "Platform policy constrains unattended synthetic-host livestreaming; prioritize disclosed pre-produced short clips and human-operated interactive LIVE."
      : "Use this source as directional evidence only. Public listings, prices and platform categories do not establish actual unit sales or conversion rates.";
    observationInsert.run(randomUUID(), source.id, PRODUCT.slug, observation, source.strength === "official-platform-policy" ? "high-policy-confidence" : "medium-directional", source.observedAt);
  }
}

export function getMarketResearchSnapshot(db: MarketResearchDb): unknown {
  return {
    sources: db.prepare("SELECT id,name,url,observed_at,evidence,strength FROM terrackia_market_sources ORDER BY observed_at DESC").all(),
    candidates: db.prepare("SELECT slug,name,category,metadata_json,status,created_at FROM terrackia_market_candidates ORDER BY created_at DESC").all(),
    locales: db.prepare("SELECT locale,label,currency_defaults FROM terrackia_locales ORDER BY locale").all(),
    guardrails: { humanApprovalRequired: true, externalPublicationEnabled: false, paymentExecutionEnabled: false, salesMetricsVerified: false }
  };
}
