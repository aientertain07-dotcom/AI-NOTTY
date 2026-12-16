import { fal } from "@fal-ai/client";
import formidable from "formidable";
import { readFile } from "node:fs/promises";

export const config = {
  api: { bodyParser: false },
};

const MODEL = "fal-ai/wan-25-preview/image-to-video";
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed." });
  }

  if (!process.env.FAL_KEY) {
    return res.status(503).json({
      error: "Video generation is not configured yet. Add FAL_KEY in Vercel Environment Variables.",
    });
  }

  try {
    fal.config({ credentials: process.env.FAL_KEY });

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

    if (!uploaded) {
      return res.status(400).json({ error: "Please select a reference image." });
    }
    if (!prompt) {
      return res.status(400).json({ error: "Please enter a motion prompt." });
    }
    if (prompt.length > 1500) {
      return res.status(400).json({ error: "Prompt must be 1500 characters or fewer." });
    }

    const buffer = await readFile(uploaded.filepath);
    const image = new File(
      [buffer],
      uploaded.originalFilename || "reference-image",
      { type: uploaded.mimetype || "image/jpeg" }
    );
    const imageUrl = await fal.storage.upload(image);

    const submitted = await fal.queue.submit(MODEL, {
      input: {
        prompt,
        image_url: imageUrl,
        duration: "10",
        resolution: "480p",
        enable_safety_checker: true,
      },
    });

    return res.status(202).json({ requestId: submitted.request_id });
  } catch (error) {
    console.error("AI-NOTTY image-to-video error:", error);
    const message = error?.httpStatus === 413 || /maxFileSize|larger than/i.test(error?.message || "")
      ? "Image is too large. Please use an image under 10 MB."
      : "Video generation could not be started. Please check your fal.ai setup and try again.";
    return res.status(500).json({ error: message });
  }
}
