import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export const uploadsRoute = new Hono<{ Bindings: Env }>().post("/", async (c) => {
  let formData: FormData;
  try {
    formData = await c.req.formData();
  } catch {
    return c.json({ error: "Invalid multipart form data" }, 400);
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return c.json({ error: "Image file is required" }, 400);
  }

  const ext = MIME_TO_EXT[file.type];
  if (!ext) {
    return c.json({ error: "Unsupported image type (use JPG, PNG, or WebP)" }, 400);
  }

  if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
    return c.json({ error: "Image must be between 1 byte and 4 MB" }, 400);
  }

  const fileName = `${crypto.randomUUID()}.${ext}`;
  const uploadsDir = join(process.cwd(), "public", "uploads");

  try {
    await mkdir(uploadsDir, { recursive: true });
    const bytes = new Uint8Array(await file.arrayBuffer());
    await writeFile(join(uploadsDir, fileName), bytes);
    return c.json({ url: `/uploads/${fileName}` }, 201);
  } catch (error) {
    console.error(
      JSON.stringify({
        message: "failed to store uploaded image",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return c.json({ error: "Failed to store uploaded image" }, 500);
  }
});
