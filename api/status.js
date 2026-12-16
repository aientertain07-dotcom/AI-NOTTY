import { fal } from "@fal-ai/client";

const MODEL = "fal-ai/wan-25-preview/image-to-video";

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed." });
  }
  if (!process.env.FAL_KEY) {
    return res.status(503).json({ error: "Video generation is not configured yet." });
  }
  const requestId = String(req.query.requestId || "");
  if (!/^[a-zA-Z0-9_-]{8,160}$/.test(requestId)) {
    return res.status(400).json({ error: "Invalid generation request." });
  }
  try {
    fal.config({ credentials: process.env.FAL_KEY });
    const status = await fal.queue.status(MODEL, { requestId, logs: false });
    if (status.status === "COMPLETED") {
      const result = await fal.queue.result(MODEL, { requestId });
      const videoUrl = result?.data?.video?.url;
      if (!videoUrl) throw new Error("No video URL returned.");
      return res.status(200).json({ status: "completed", videoUrl });
    }
    if (status.status === "FAILED") {
      return res.status(200).json({ status: "failed", error: "Video generation failed. Please try again." });
    }
    return res.status(200).json({ status: "processing" });
  } catch (error) {
    console.error("AI-NOTTY video status error:", error);
    return res.status(500).json({ error: "Could not check video status. Please try again." });
  }
}
