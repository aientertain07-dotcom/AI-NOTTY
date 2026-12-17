import formidable from "formidable";
import { readFile } from "node:fs/promises";

export const config = { api: { bodyParser: false } };

const SPACE_URL = "https://zerogpu-aoti-wan2-2-fp8da-aoti-faster.hf.space";
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const NEGATIVE_PROMPT =
  "static image, blurry, low quality, flicker, distorted face, deformed body, extra limbs, extra fingers, duplicate people, text, subtitles, watermark";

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
      error: "Hugging Face is not configured. Add HF_TOKEN to Vercel Preview Environment Variables.",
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
      console.error("Hugging Face image upload failed:", uploadResponse.status, detail);
      if (uploadResponse.status === 429) {
        throw new Error("இன்றைய இலவச GPU நேரம் முடிந்திருக்கலாம் அல்லது சேவை பிஸியாக இருக்கலாம். சிறிது நேரம் கழித்து முயற்சி செய்யுங்கள்.");
      }
      throw new Error("படத்தை வீடியோ சேவைக்கு அனுப்ப முடியவில்லை. சிறிது நேரம் கழித்து முயற்சி செய்யுங்கள்.");
    }

    const uploadedPaths = await uploadResponse.json();
    const imagePath = Array.isArray(uploadedPaths) ? uploadedPaths[0] : null;
    if (typeof imagePath !== "string" || !imagePath.startsWith("/tmp/")) {
      throw new Error("பட upload-இல் சரியான file path கிடைக்கவில்லை.");
    }

    // This Space's generate_video endpoint accepts these inputs in this exact order.
    // Its model currently supports a maximum of 5 seconds (80 frames at 16 fps).
    const data = [
      {
        path: imagePath,
        orig_name: uploaded.originalFilename || "reference-image.jpg",
        mime_type: uploaded.mimetype || "image/jpeg",
        size: imageBuffer.length,
        meta: { _type: "gradio.FileData" },
      },
      prompt,
      4,
      NEGATIVE_PROMPT,
      5.0,
      1.0,
      1.0,
      42,
      true,
    ];

    const generateResponse = await fetch(`${SPACE_URL}/gradio_api/call/v2/generate_video`, {
      method: "POST",
      headers: hfHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ data }),
    });

    if (!generateResponse.ok) {
      const detail = await generateResponse.text();
      console.error("Hugging Face generation submission failed:", generateResponse.status, detail);
      if (generateResponse.status === 429) {
        throw new Error("இலவச GPU வரம்பு முடிந்திருக்கலாம் அல்லது queue நிரம்பியுள்ளது. பிறகு முயற்சி செய்யுங்கள்.");
      }
      throw new Error("வீடியோ உருவாக்கத்தைத் தொடங்க முடியவில்லை. சேவை பதிலைச் சரிபார்க்கவும்.");
    }

    const submitted = await generateResponse.json();
    if (!submitted?.event_id) {
      console.error("Unexpected Gradio submit response:", submitted);
      throw new Error("வீடியோ சேவையிலிருந்து request ID கிடைக்கவில்லை.");
    }

    return res.status(202).json({ requestId: submitted.event_id });
  } catch (error) {
    console.error("AI-NOTTY generation error:", error);
    const message =
      error?.httpStatus === 413 || /maxFileSize|larger than/i.test(error?.message || "")
        ? "10 MB-க்கு குறைவான படத்தைத் தேர்வு செய்யுங்கள்."
        : error.message || "வீடியோ உருவாக்கத்தைத் தொடங்க முடியவில்லை.";
    return res.status(500).json({ error: message });
  }
}
