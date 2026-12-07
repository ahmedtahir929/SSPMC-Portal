import Newsletter from "../models/Newsletter.js";

export const subscribeNewsletter = async (req, res) => {
  try {
    const { email } = req.body;

    if (typeof email !== "string" || !email.trim()) {
      return res
        .status(400)
        .json({ message: "Email input field cannot be left blank." });
    }

    // Rely on unique email index to avoid redundant read-before-write round trip
    await Newsletter.create({ email: email.toLowerCase().trim() });

    return res.status(201).json({
      message: "Awesome! You've successfully subscribed to the SSPMC newsletter.",
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({
        message: "This email is already subscribed to our newsletter updates!",
      });
    }
    if (error.name === "ValidationError") {
      return res.status(400).json({ message: error.message });
    }
    const payload = {
      message: "Failed to process newsletter subscription query.",
    };
    if (process.env.NODE_ENV !== "production" && error?.message) {
      payload.error = error.message;
    }
    return res.status(500).json(payload);
  }
};
