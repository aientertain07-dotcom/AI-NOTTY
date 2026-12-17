const SPACE_URL = "https://zerogpu-aoti-wan2-2-fp8da-aoti-faster.hf.space";

function parseSse(streamText) {
  const events = [];
  let eventName = "";
  let dataLines = [];

  for (const line of streamText.split(/\r?\n/)) {
    if (line.startsWith("event:")) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trim());
    } else if (!line.trim()) {
      if (eventName || dataLines.length) {
        events.push({ event: eventName, data: dataLines.join("\n") });
      }
      eventName = "";
      dataLines = [];
    }
  }
  if (eventName || dataLines.length) {
    events.push({ event: eventName, data: dataLines.join("\n") });
  }

  return events.findLast((item) => item.event === "complete" || item.event === "error") || null;
}

function findVideoPath(value, depth = 0) {
  if (depth > 5 || value == null) return null;
  if (typeof value === "string") return value.startsWith("/tmp/") ? value : null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findVideoPath(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value === "object") {
    if (typeof value.path === "string" && value.path.startsWith("/tmp/")) return value.path;
    for (const key of ["video", "data", "value", "output"]) {
      if (key in value) {
        const found = findVideoPath(value[key], depth + 1);
        if (found) return found;
      }
    }
  }
  return null;
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed." });
  }

  const token = process.env.HF_TOKEN;
  if (!token) return res.status(503).json({ error: "Hugging Face token is not configured." });

  const requestId = String(req.query.requestId || "");
  if (!/^[a-zA-Z0-9_-]{8,160}$/.test(requestId)) {
    return res.status(400).json({ error: "Invalid generation request." });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(
      `${SPACE_URL}/gradio_api/call/generate_video/${encodeURIComponent(requestId)}`,
      {
        headers: {
          "X-HF-Authorization": `Bearer ${token}`,
          Accept: "text/event-stream",
        },
        signal: controller.signal,
      }
    );

    if (!response.ok) {
      const detail = await response.text();
      console.error("Hugging Face status check failed:", response.status, detail);
      if (response.status === 404) return res.status(200).json({ status: "processing" });
      return res.status(502).json({ error: "வீடியோ நிலையைச் சரிபார்க்க முடியவில்லை." });
    }

    const event = parseSse(await response.text());
    if (!event) return res.status(200).json({ status: "processing" });

    if (event.event === "error") {
      console.error("Wan 2.2 generation error:", event.data);
      let detail = String(event.data || "").trim();
      try {
        const parsed = JSON.parse(detail);
        if (typeof parsed === "string") detail = parsed;
        else if (parsed && typeof parsed === "object") {
          detail = String(parsed.error || parsed.message || parsed.detail || JSON.stringify(parsed));
        }
      } catch {}
      const safeDetail = detail.replace(/Bearer\\s+\\S+/gi, "Bearer [redacted]").slice(0, 500);
      return res.status(200).json({
        status: "failed",
        error: safeDetail
          ? "Hugging Face சேவை பிழை: " + safeDetail
          : "வீடியோ உருவாக்கம் தோல்வியடைந்தது. சேவை காரணத்தைத் தரவில்லை.",
      });
    }

    let result;
    try {
      result = JSON.parse(event.data);
    } catch {
      console.error("Could not parse Gradio completion data:", event.data);
      throw new Error("வீடியோ சேவை புரியாத பதிலைத் தந்துள்ளது.");
    }

    const videoPath = findVideoPath(result);
    if (!videoPath) {
      console.error("No video path found in Gradio result:", result);
      throw new Error("வீடியோ கோப்பு கிடைக்கவில்லை.");
    }

    return res.status(200).json({
      status: "completed",
      videoUrl: `/api/video?file=${encodeURIComponent(videoPath)}`,
    });
  } catch (error) {
    if (error.name === "AbortError") {
      return res.status(200).json({ status: "processing" });
    }
    console.error("AI-NOTTY status error:", error);
    return res.status(500).json({ error: error.message || "வீடியோ நிலையைச் சரிபார்க்க முடியவில்லை." });
  } finally {
    clearTimeout(timeout);
  }
}
