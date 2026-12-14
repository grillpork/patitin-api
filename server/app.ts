import { Hono } from "hono";
import { cors } from "hono/cors";
import { categoriesRoute } from "./routes/categories";
import { financeRoute } from "./routes/finance";
import { ingredientsRoute } from "./routes/ingredients";
import { ordersRoute } from "./routes/orders";
import { productsRoute } from "./routes/products";
import { receivingRoute } from "./routes/receiving";
import { recipesRoute } from "./routes/recipes";
import { uploadsRoute } from "./routes/uploads";

export const app = new Hono<{ Bindings: Env }>()
  .basePath("/api")
  .use(
    "*",
    cors({
      origin: "*",
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowHeaders: ["Content-Type", "Authorization"],
    }),
  )
  .get("/health", (c) => c.json({ ok: true }))
  .route("/categories", categoriesRoute)
  .route("/finance", financeRoute)
  .route("/ingredients", ingredientsRoute)
  .route("/orders", ordersRoute)
  .route("/products", productsRoute)
  .route("/receiving", receivingRoute)
  .route("/recipes", recipesRoute)
  .route("/uploads", uploadsRoute);

export type AppType = typeof app;
