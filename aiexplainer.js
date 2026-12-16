/**
 * One-time LLM explainer for IPO company overview, strengths & risks.
 * Called ONLY ONCE when a new IPO enters the database, then cached permanently.
 */
export async function generateIpoSummary(ipo) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      overviewHinglish: `${ipo.name} (${ipo.symbol}) ek ${ipo.type === "SME" ? "SME" : "Mainboard"} IPO hai jiska price band ${ipo.priceRange} aur issue size ${ipo.issueSize} hai.`,
      keyStrengths: ipo.strengths?.length
        ? ipo.strengths
        : ["Established domestic market presence", "Issue proceeds planned for growth & working capital"],
      keyRisks: ipo.risks?.length
        ? ipo.risks
        : ["Market & valuation sensitivity", "Sector competition and execution risks"],
      generatedBy: "rule-fallback",
    };
  }

  const prompt = `
You are an Indian stock market analyst explaining an IPO to retail investors in simple, neutral Hinglish (mix of Hindi and English).
Do NOT invent live subscription numbers or price predictions. Base your summary strictly on these facts:
- Company: ${ipo.name} (${ipo.symbol})
- Segment: ${ipo.type}
- Price Band: ${ipo.priceRange}
- Issue Size: ${ipo.issueSize}
- Raw About: ${ipo.about || "Not provided"}

Return strictly valid JSON with keys:
{
  "overviewHinglish": "2-3 sentences explaining business model simply in Hinglish",
  "keyStrengths": ["point 1", "point 2"],
  "keyRisks": ["risk 1", "risk 2"]
}
`.trim();

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.3 },
      }),
    });

    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const parsed = JSON.parse(rawText);

    return {
      overviewHinglish: parsed.overviewHinglish || ipo.about,
      keyStrengths: Array.isArray(parsed.keyStrengths) ? parsed.keyStrengths : [],
      keyRisks: Array.isArray(parsed.keyRisks) ? parsed.keyRisks : [],
      generatedBy: "gemini-2.5-flash",
    };
  } catch (err) {
    console.warn(`[AI Explainer] Skipped for ${ipo.symbol}:`, err.message);
    return null;
  }
}