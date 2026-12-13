import { Hono } from "hono";

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const SAFE_FILENAME_RE = /^[a-f0-9-]+\.(jpg|png|webp)$/i;

const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const EXT_TO_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

interface UploadsBindings extends Env {
  R2_PUBLIC_URL?: string;
}

export const uploadsRoute = new Hono<{ Bindings: UploadsBindings }>()
  .post("/", async (c) => {
    const bucket = c.env?.UPLOADS_BUCKET;
    if (!bucket) {
      return c.json({ error: "R2 uploads bucket is not configured" }, 500);
    }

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
      return c.json(
        { error: "Unsupported image type (use JPG, PNG, or WebP)" },
        400,
      );
    }

    if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
      return c.json({ error: "Image must be between 1 byte and 4 MB" }, 400);
    }

    const fileName = `${crypto.randomUUID()}.${ext}`;
    const objectKey = `uploads/${fileName}`;

    try {
      const bytes = await file.arrayBuffer();
      await bucket.put(objectKey, bytes, {
        httpMetadata: {
          contentType: file.type,
          cacheControl: "public, max-age=31536000, immutable",
        },
      });

      const publicBase = c.env.R2_PUBLIC_URL?.trim().replace(/\/+$/, "");
      const url = publicBase
        ? `${publicBase}/${objectKey}`
        : `${new URL(c.req.url).origin}/api/uploads/${fileName}`;

      return c.json({ url, key: objectKey }, 201);
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to store uploaded image in R2",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to store uploaded image" }, 500);
    }
  })
  .get("/:fileName", async (c) => {
    const bucket = c.env?.UPLOADS_BUCKET;
    if (!bucket) {
      return c.json({ error: "R2 uploads bucket is not configured" }, 500);
    }

    const fileName = c.req.param("fileName")?.trim() ?? "";
    if (!SAFE_FILENAME_RE.test(fileName)) {
      return c.json({ error: "Invalid file name" }, 400);
    }

    try {
      const object = await bucket.get(`uploads/${fileName}`);
      if (!object) {
        return c.json({ error: "Image not found" }, 404);
      }

      const ext = fileName.split(".").pop()?.toLowerCase() ?? "jpg";
      const headers = new Headers();
      headers.set(
        "Content-Type",
        object.httpMetadata?.contentType ?? EXT_TO_MIME[ext] ?? "application/octet-stream",
      );
      headers.set(
        "Cache-Control",
        object.httpMetadata?.cacheControl ?? "public, max-age=31536000, immutable",
      );
      if (object.httpEtag) {
        headers.set("ETag", object.httpEtag);
      }

      return new Response(object.body, { status: 200, headers });
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "failed to fetch image from R2",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ error: "Failed to load image" }, 500);
    }
  });
