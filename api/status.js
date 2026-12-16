const SPACE_URL = "https://ast-1320-wan-2-2-14b-image-to-video-lightning.hf.space";

function parseSse(text) {
  let currentEvent = "";
  const dataLines = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("event:")) currentEvent = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    else if (!line.trim() && currentEvent) {
      if (currentEvent === "complete" || currentEvent === "error") {
        return { event: currentEvent, data: dataLines.join("\n") };
      }
      currentEvent = "";
      dataLines.length = 0;
    }
  }
  if (currentEvent === "complete" || currentEvent === "error") {
    return { event: currentEvent, data: dataLines.join("\n") };
  }
  return null;
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed." });
  }

  const token = process.env.HF_TOKEN;
  if (!token) return res.status(503).json({ error: "Hugging Face is not configured yet." });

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
      if (response.status === 404) {
        return res.status(200).json({ status: "processing" });
      }
      return res.status(502).json({ error: "Could not check the video generation status." });
    }

    const eventStream = await response.text();
    const result = parseSse(eventStream);
    if (!result) return res.status(200).json({ status: "processing" });

    if (result.event === "error") {
      console.error("Wan 2.2 generation error:", result.data);
      return res.status(200).json({
        status: "failed",
        error: "Video generation failed. The free service may be busy; please try again later.",
      });
    }

    let outputs;
    try {
      outputs = JSON.parse(result.data);
    } catch {
      throw new Error("The video service returned an unreadable result.");
    }

    const videoFile = Array.isArray(outputs)
      ? (outputs[1]?.path ? outputs[1] : outputs[0])
      : null;
    if (!videoFile?.path || typeof videoFile.path !== "string") {
      throw new Error("The video service did not return a downloadable video.");
    }

    const videoUrl = `/api/video?file=${encodeURIComponent(videoFile.path)}`;
    return res.status(200).json({ status: "completed", videoUrl });
  } catch (error) {
    if (error.name === "AbortError") {
      return res.status(200).json({ status: "processing" });
    }
    console.error("AI-NOTTY Wan 2.2 status error:", error);
    return res.status(500).json({ error: "Could not check video status. Please try again." });
  } finally {
    clearTimeout(timeout);
  }
}
