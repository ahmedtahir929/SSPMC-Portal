import mongoose from "mongoose";
import dns from "dns";

mongoose.set("sanitizeFilter", true);

if (process.env.DNS_SERVERS) {
  const customServers = process.env.DNS_SERVERS.split(",")
    .map((server) => server.trim())
    .filter(Boolean);
  if (customServers.length > 0) {
    dns.setServers(customServers);
  }
}

const connectDB = async () => {
  const rawUri = process.env.MONGO_URI;
  const mongoUri = rawUri
    ? rawUri.trim().replace(/^['"]|['"]$/g, "")
    : "";

  if (!mongoUri) {
    throw new Error(
      "MONGO_URI environment variable is missing. Please configure it before starting the server.",
    );
  }

  try {
    const conn = await mongoose.connect(mongoUri, {
      maxPoolSize: 10,
      minPoolSize: 2,
      serverSelectionTimeoutMS: 10000,
      socketTimeoutMS: 45000,
      family: 4,
    });

    console.log(`MongoDB Connected: ${conn.connection.host}`);
    return conn;
  } catch (error) {
    if (
      error.code === "ENOTFOUND" ||
      String(error.message).includes("querySrv")
    ) {
      console.error(
        "MongoDB SRV DNS resolution failed. Check if your MongoDB Atlas cluster is paused, deleted, or renamed, verify MONGO_URI in your environment variables, or switch to the standard non-SRV connection string.",
      );
    }
    throw error;
  }
};

export default connectDB;
