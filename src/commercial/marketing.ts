import { randomUUID } from "node:crypto";

export interface MarketingInference {
  chat(input: {
    tier?: "reasoning" | "fast" | "cheap";
    messages: Array<{ role: "user" | "system" | "assistant"; content: string }>;
    maxTokens?: number;
    temperature?: number;
  }): Promise<{ content?: string; metadata?: { modelId?: string } }>;
}
export interface MarketingSqlite {
  exec(sql: string): unknown;
  prepare(sql: string): { run(...params: unknown[]): { changes: number } };
}
export interface CampaignBrief {
  productName: string;
  audience: string;
  differentiator: string;
  channel: "tiktok" | "reels" | "shorts" | "multi";
  tone?: string;
  virtualActor?: { description: string; brandRole: string };
}
export interface CampaignDraft {
  id: string;
  brief: CampaignBrief;
  content: string;
  model: string;
  status: "draft";
  createdAt: string;
}

/** Creates reviewable marketing assets and visual-generation direction; never publishes. */
export class TerrackiaMarketingStudio {
  constructor(private readonly db: MarketingSqlite, private readonly inference: MarketingInference) {
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS terrackia_campaign_drafts (" +
      "id TEXT PRIMARY KEY, brief_json TEXT NOT NULL, content TEXT NOT NULL, " +
      "model TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', created_at TEXT NOT NULL)"
    );
  }

  async createCampaignDraft(brief: CampaignBrief): Promise<CampaignDraft> {
    if (!brief.productName?.trim() || !brief.audience?.trim() || !brief.differentiator?.trim()) {
      throw new Error("INVALID_CAMPAIGN_BRIEF");
    }
    const actor = brief.virtualActor
      ? "Virtual actor: " + brief.virtualActor.description + ". Brand role: " + brief.virtualActor.brandRole
      : "No virtual actor requested.";
    const prompt = [
      "You are the creative studio for Terrackia. Produce a fully localized campaign package in es (neutral Spanish), en (international English) and pt-BR (Brazilian Portuguese). Localize idioms, hooks and CTAs rather than literal translations.",
      "For each locale include 10 opening hooks, 3 short scripts (15-30 seconds), shot lists, captions and CTA variants; also include one shared visual-generation prompt and a fact-check checklist.",
      "Optimize for TikTok, Instagram Reels and YouTube Shorts as specified.",
      "If a virtual actor is requested, make the character clearly fictional and label the character/content as AI-generated in the publication notes.",
      "Never imitate a real person's face, voice, identity or mannerisms. Never invent testimonials, first-person customer experiences, product outcomes or endorsements.",
      "Do not create or publish media. The output is a draft for review.",
      "Product: " + brief.productName,
      "Audience: " + brief.audience,
      "Differentiator: " + brief.differentiator,
      "Channel: " + brief.channel,
      "Tone: " + (brief.tone || "clear, warm, credible"),
      actor,
    ].join("\n");
    const result = await this.inference.chat({
      tier: "reasoning",
      messages: [{ role: "user", content: prompt }],
      maxTokens: 4500,
      temperature: 0.65,
    });
    const content = result.content?.trim();
    if (!content) throw new Error("CAMPAIGN_DRAFT_EMPTY");
    const draft: CampaignDraft = {
      id: randomUUID(),
      brief,
      content,
      model: result.metadata?.modelId || "configured-local-model",
      status: "draft",
      createdAt: new Date().toISOString(),
    };
    this.db.prepare(
      "INSERT INTO terrackia_campaign_drafts (id,brief_json,content,model,status,created_at) VALUES (?,?,?,?,'draft',?)"
    ).run(draft.id, JSON.stringify(brief), content, draft.model, draft.createdAt);
    return draft;
  }
}
