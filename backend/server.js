import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import mongoose from "mongoose";
import passport from "passport";
import path from "path";
import { fileURLToPath } from "url";

import connectDB from "./config/db.js";
import "./config/passport.js"; // Loads and initializes the Google Strategy
import userRouter from "./routes/userRoutes.js";
import contactRouter from "./routes/contactRoutes.js";
import serviceRouter from "./routes/serviceRoutes.js";
import newsletterRouter from "./routes/newsletterRoutes.js";

if (!process.env.JWT_SECRET) {
  console.error("FATAL: JWT_SECRET environment variable is required.");
  process.exit(1);
}

const PORT = process.env.PORT || 4000;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

// Trust the first proxy (Render/reverse proxy) for accurate rate-limit IPs
app.set("trust proxy", 1);

// Security HTTP headers
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  }),
);

// Configure CORS cleanly for Axios communication
const normalizedFrontendUrl = process.env.FRONTEND_URL?.replace(/\/$/, "");
const allowedOrigins = [
  "http://localhost:5173", // Local frontend during development
  "https://sspmc.vercel.app", // Vercel deployed frontend
  "https://sspmc.onrender.com", // Render hosted frontend if used
  normalizedFrontendUrl,
].filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      const corsError = new Error(
        "CORS policy does not allow access from this origin.",
      );
      corsError.statusCode = 403;
      return callback(corsError);
    },
    methods: ["GET", "POST", "PUT", "DELETE"],
    exposedHeaders: ["x-refresh-token"],
    credentials: true,
  }),
);

app.use(express.json({ limit: "100kb" }));
app.use(passport.initialize());

// Rate limiters
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests. Please try again later." },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    message: "Too many authentication attempts. Please try again later.",
  },
});

const submissionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many submissions. Please try again later." },
});

app.use("/api", apiLimiter);
app.use("/api/users/login", authLimiter);
app.use("/api/users/signup", authLimiter);
app.use("/api/contact/feedback", submissionLimiter);
app.use("/api/newsletter/subscribe", submissionLimiter);

// Health check endpoint
app.get("/health", (req, res) => {
  res.status(200).json({ status: "ok" });
});

// Static files
app.use("/uploads", express.static(path.join(__dirname, "uploads/avatars")));
app.use(
  "/uploads/hospitals",
  express.static(path.join(__dirname, "uploads/hospitals")),
);
app.use(
  "/uploads/restaurants",
  express.static(path.join(__dirname, "uploads/restaurants")),
);
app.use("/uploads/parks", express.static(path.join(__dirname, "uploads/parks")));

// Endpoints routing
app.use("/api/users", userRouter);
app.use("/api/services", serviceRouter);
app.use("/api/contact", contactRouter);
app.use("/api/newsletter", newsletterRouter);

// Global error handler
app.use((err, req, res, next) => {
  if (
    err.name === "MulterError" ||
    err.message?.includes("Invalid asset specification")
  ) {
    return res.status(400).json({ message: err.message });
  }

  if (err.statusCode === 403 || err.message?.startsWith("CORS policy")) {
    return res.status(403).json({ message: err.message });
  }

  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Malformed JSON request body." });
  }

  console.error("Unhandled Server Error:", err);
  const responseBody = { message: "Internal server error." };
  if (process.env.NODE_ENV !== "production") {
    responseBody.error = err.message;
  }
  return res.status(err.statusCode || 500).json(responseBody);
});

let server;

const startServer = async () => {
  try {
    await connectDB();
    server = app.listen(PORT, () => {
      console.log(`Server active at port:${PORT}`);
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
};

const shutdown = async (signal) => {
  console.log(`Received ${signal}. Shutting down gracefully...`);
  if (server) {
    server.close(async () => {
      await mongoose.connection.close();
      process.exit(0);
    });
  } else {
    await mongoose.connection.close();
    process.exit(0);
  }
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

startServer();
