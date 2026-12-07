import Contact from "../models/Contact.js";

export const createContactSubmission = async (req, res) => {
  try {
    const { name, email, type, message } = req.body;

    if (
      typeof name !== "string" ||
      typeof email !== "string" ||
      typeof message !== "string" ||
      !name.trim() ||
      !email.trim() ||
      !message.trim() ||
      (type !== undefined && typeof type !== "string")
    ) {
      return res.status(400).json({ message: "All form fields are mandatory." });
    }

    const newSubmission = new Contact({
      name: name.trim(),
      email: email.toLowerCase().trim(),
      type: type ? type.trim() : "general",
      message: message.trim(),
      // If client is unsigned, req.user.role is 'unsigned', meaning ID is omitted (null)
      userId: req.user && req.user.role !== "unsigned" ? req.user.id : null,
    });

    await newSubmission.save();
    return res.status(201).json({ message: "Feedback submitted successfully." });
  } catch (error) {
    if (error.name === "ValidationError") {
      return res.status(400).json({ message: error.message });
    }
    const payload = { message: "Submission failure." };
    if (process.env.NODE_ENV !== "production" && error?.message) {
      payload.error = error.message;
    }
    return res.status(500).json(payload);
  }
};
