import formidable from "formidable";
import { readFile } from "node:fs/promises";

export const config = {
  api: { bodyParser: false },
};

const SPACE_URL = "https://ast-1320-wan-2-2-14b-image-to-video-lightning.hf.space";
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const NEGATIVE_PROMPT = "Bright tones, overexposed, static, blurred details, subtitles, style, works, paintings, images, static, overall gray, worst quality, low quality, JPEG compression residue, ugly, incomplete, extra fingers, poorly drawn hands, poorly drawn faces, deformed, disfigured, misshapen limbs, fused fingers, still picture, messy background, three legs, many people in the background, walking backwards";

function hfHeaders(token, extra = {}) {
  return { "X-HF-Authorization": `Bearer ${token}`, ...extra };
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed." });
  }

  const token = process.env.HF_TOKEN;
  if (!token) {
    return res.status(503).json({
      error: "Hugging Face is not configured. Add HF_TOKEN in Vercel Preview Environment Variables.",
    });
  }

  try {
    const form = formidable({
      maxFileSize: MAX_IMAGE_BYTES,
      maxFiles: 1,
      multiples: false,
      filter: ({ mimetype }) => Boolean(mimetype && mimetype.startsWith("image/")),
    });

    const [fields, files] = await form.parse(req);
    const uploaded = Array.isArray(files.image) ? files.image[0] : files.image;
    const promptValue = Array.isArray(fields.prompt) ? fields.prompt[0] : fields.prompt;
    const prompt = String(promptValue || "").trim();

    if (!uploaded) return res.status(400).json({ error: "Please select a reference image." });
    if (!prompt) return res.status(400).json({ error: "Please enter a motion prompt." });
    if (prompt.length > 1500) return res.status(400).json({ error: "Prompt must be 1500 characters or fewer." });

    const imageBuffer = await readFile(uploaded.filepath);
    const imageForm = new FormData();
    imageForm.append(
      "files",
      new Blob([imageBuffer], { type: uploaded.mimetype || "image/jpeg" }),
      uploaded.originalFilename || "reference-image.jpg"
    );

    const uploadResponse = await fetch(`${SPACE_URL}/gradio_api/upload`, {
      method: "POST",
      headers: hfHeaders(token),
      body: imageForm,
    });
    if (!uploadResponse.ok) {
      const detail = await uploadResponse.text();
      console.error("Hugging Face upload failed:", uploadResponse.status, detail);
      throw new Error(uploadResponse.status === 429
        ? "Hugging Face is busy or the free quota is used. Please try again later."
        : "Could not upload the image to the free video service.");
    }

    const uploadedPaths = await uploadResponse.json();
    const imagePath = Array.isArray(uploadedPaths) ? uploadedPaths[0] : null;
    if (!imagePath || typeof imagePath !== "string") throw new Error("The image upload did not return a file path.");

    const payload = {
      input_image: { path: imagePath, meta: { _type: "gradio.FileData" } },
      last_image: { path: imagePath, meta: { _type: "gradio.FileData" } },
      prompt,
      steps: 6,
      negative_prompt: NEGATIVE_PROMPT,
      duration_seconds: 5.1,
      guidance_scale: 1,
      guidance_scale_2: 1,
      seed: 0,
      randomize_seed: true,
      quality: 6,
      scheduler: "UniPCMultistep",
      flow_shift: 3.0,
      frame_multiplier: "16",
      safe_mode: true,
      auto_lora_enabled: true,
      video_component: true,
    };

    const generateResponse = await fetch(`${SPACE_URL}/gradio_api/call/v2/generate_video`, {
      method: "POST",
      headers: hfHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    });

    if (!generateResponse.ok) {
      const detail = await generateResponse.text();
      console.error("Hugging Face generation request failed:", generateResponse.status, detail);
      throw new Error(generateResponse.status === 429
        ? "The free video service is busy or its daily quota has been reached. Please try later."
        : "The free video service could not start generation. Please try again.");
    }

    const submitted = await generateResponse.json();
    if (!submitted?.event_id) throw new Error("The video service did not return a request ID.");

    return res.status(202).json({ requestId: submitted.event_id });
  } catch (error) {
    console.error("AI-NOTTY Wan 2.2 generation error:", error);
    const message = error?.httpStatus === 413 || /maxFileSize|larger than/i.test(error?.message || "")
      ? "Image is too large. Please use an image under 10 MB."
      : error.message || "Video generation could not be started. Please try again.";
    return res.status(500).json({ error: message });
  }
}
