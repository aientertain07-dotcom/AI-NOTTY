import { Readable } from "node:stream";

// Keep this URL identical to the Space used by api/generate.js and api/status.js.
// Gradio temporary output files belong to the Space that generated them.
const SPACE_URL = "https://zerogpu-aoti-wan2-2-fp8da-aoti-faster.hf.space";

export const config = { api: { responseLimit: false } };

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).end("Method not allowed.");
  }

  const token = process.env.HF_TOKEN;
  if (!token) return res.status(503).end("Hugging Face is not configured.");

  const filePath = String(req.query.file || "");
  if (!filePath.startsWith("/tmp/") || filePath.length > 2000 || filePath.includes("..")) {
    return res.status(400).end("Invalid video file.");
  }

  try {
    const upstream = await fetch(new URL(`/gradio_api/file=${filePath}`, SPACE_URL), {
      headers: { "X-HF-Authorization": `Bearer ${token}` },
    });

    if (!upstream.ok || !upstream.body) {
      console.error("HF video download failed", upstream.status);
      return res.status(502).end("Could not download generated video.");
    }

    res.statusCode = 200;
    res.setHeader("Content-Type", upstream.headers.get("content-type") || "video/mp4");
    res.setHeader("Content-Disposition", 'inline; filename="ai-notty-video.mp4"');
    res.setHeader("Cache-Control", "private, no-store");

    await new Promise((resolve, reject) => {
      Readable.fromWeb(upstream.body).pipe(res);
      res.on("finish", resolve);
      res.on("error", reject);
    });
  } catch (error) {
    console.error("AI-NOTTY video proxy error", error);
    if (!res.headersSent) res.status(500).end("Could not stream generated video.");
    else res.end();
  }
}
