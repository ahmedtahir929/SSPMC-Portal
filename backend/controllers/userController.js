import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import User from "../models/User.js";
import { uploadBufferToCloudinary } from "../utils/cloudinaryUpload.js";

const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/;

const isValidObjectId = (id) => mongoose.Types.ObjectId.isValid(id);

const sendServerError = (res, message, error) => {
  const payload = { message };
  if (process.env.NODE_ENV !== "production" && error?.message) {
    payload.error = error.message;
  }
  return res.status(500).json(payload);
};

// Handles new user registration and initial validation
export const createUser = async (req, res) => {
  try {
    const { firstname, lastname, email, password } = req.body;

    if (
      typeof firstname !== "string" ||
      typeof lastname !== "string" ||
      typeof email !== "string" ||
      typeof password !== "string" ||
      !firstname.trim() ||
      !lastname.trim() ||
      !email.trim() ||
      !password
    ) {
      return res.status(400).json({ message: "All fields required." });
    }

    if (!PASSWORD_REGEX.test(password)) {
      return res.status(400).json({
        message:
          "Password must be at least 8 characters long and contain at least one uppercase letter, one lowercase letter, and one number.",
      });
    }

    const newUser = await User.create({
      firstname: firstname.trim(),
      lastname: lastname.trim(),
      email: email.toLowerCase().trim(),
      password,
      role: "user", // Always enforce standard role on public signup
    });

    const { password: _, ...userResponse } = newUser.toObject();
    return res
      .status(201)
      .json({ message: "User Created Successfully!", user: userResponse });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ message: "Email already exists." });
    }
    if (error.name === "ValidationError") {
      return res.status(400).json({ message: error.message });
    }
    return sendServerError(res, "Registration failed.", error);
  }
};

// Verifies credentials and returns a JWT token
export const loginUser = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (
      typeof email !== "string" ||
      typeof password !== "string" ||
      !email.trim() ||
      !password
    ) {
      return res
        .status(400)
        .json({ message: "Email and password are required." });
    }

    // Find user and explicitly include password hash for verification
    const user = await User.findOne({
      email: email.toLowerCase().trim(),
      isDeleted: false,
    }).select("+password");

    if (!user) {
      return res.status(401).json({ message: "Invalid email or password." });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(401).json({ message: "Invalid email or password." });
    }

    const token = jwt.sign(
      { id: user._id, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: "1h" },
    );

    const { password: _, ...userResponse } = user.toObject();
    return res.status(200).json({
      message: "Login successful.",
      token,
      user: userResponse,
    });
  } catch (error) {
    return sendServerError(res, "Login failed.", error);
  }
};

// Fetches all users who are not soft-deleted
export const getUsers = async (req, res) => {
  try {
    let query = User.find({ isDeleted: false })
      .select("-password")
      .sort({ createdAt: -1 });

    if (req.query.page !== undefined || req.query.limit !== undefined) {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
      query = query.skip((page - 1) * limit).limit(limit);
    }

    const users = await query.lean();
    return res.status(200).json(users);
  } catch (error) {
    return sendServerError(res, "Fetch failed.", error);
  }
};

// Fetches a specific active user by their ID
export const getUserById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid user ID format." });
    }

    if (req.user.role !== "admin" && req.user.id !== id) {
      return res
        .status(403)
        .json({ message: "Unauthorized to access this profile." });
    }

    const user = await User.findOne({
      _id: id,
      isDeleted: false,
    })
      .select("-password")
      .lean();

    if (!user) return res.status(404).json({ message: "User not found." });

    return res.status(200).json(user);
  } catch (error) {
    return sendServerError(res, "Fetch failed.", error);
  }
};

// Updates user profile information while checking email uniqueness atomically
export const updateUserDetails = async (req, res) => {
  try {
    const { firstname, lastname, email } = req.body;
    const targetUserId = req.params.id;

    if (!isValidObjectId(targetUserId)) {
      return res.status(400).json({ message: "Invalid user ID format." });
    }

    // Protect against ID spoofing
    if (req.user.role !== "admin" && req.user.id !== targetUserId) {
      return res
        .status(403)
        .json({ message: "Unauthorized to modify this profile." });
    }

    const updateData = {};
    if (typeof firstname === "string" && firstname.trim()) {
      updateData.firstname = firstname.trim();
    }
    if (typeof lastname === "string" && lastname.trim()) {
      updateData.lastname = lastname.trim();
    }
    if (typeof email === "string" && email.trim()) {
      updateData.email = email.toLowerCase().trim();
    }

    if (Object.keys(updateData).length === 0) {
      return res
        .status(400)
        .json({ message: "No valid profile fields provided to update." });
    }

    const updatedUser = await User.findOneAndUpdate(
      { _id: targetUserId, isDeleted: false },
      { $set: updateData },
      { new: true, runValidators: true },
    )
      .select("-password")
      .lean();

    if (!updatedUser) {
      return res.status(404).json({ message: "User not found." });
    }

    return res.status(200).json({
      message: "Profile updated successfully.",
      user: updatedUser,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res
        .status(400)
        .json({ message: "This email address is already registered." });
    }
    if (error.name === "ValidationError") {
      return res.status(400).json({ message: error.message });
    }
    return sendServerError(res, "Update failed.", error);
  }
};

// Route handler for secure password modifications
export const updatePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid user ID format." });
    }

    if (
      typeof currentPassword !== "string" ||
      typeof newPassword !== "string" ||
      !currentPassword ||
      !newPassword
    ) {
      return res
        .status(400)
        .json({ message: "Both current and new passwords are required." });
    }

    // Protect against ID spoofing
    if (req.user.role !== "admin" && req.user.id !== id) {
      return res
        .status(403)
        .json({ message: "Unauthorized to modify this profile." });
    }

    if (!PASSWORD_REGEX.test(newPassword)) {
      return res.status(400).json({
        message:
          "Password must be at least 8 characters long and contain at least one uppercase letter, one lowercase letter, and one number.",
      });
    }

    const user = await User.findOne({ _id: id, isDeleted: false }).select(
      "+password",
    );
    if (!user) return res.status(404).json({ message: "User not found." });

    await user.updateUserPassword(currentPassword, newPassword);
    return res.status(200).json({ message: "Password updated successfully." });
  } catch (error) {
    if (error.message === "Current password matches incorrectly.") {
      return res.status(401).json({ message: "Incorrect current password." });
    }
    if (
      error.message ===
      "Password login is not enabled for this Google-authenticated account."
    ) {
      return res.status(400).json({ message: error.message });
    }
    return sendServerError(res, "Password update failed.", error);
  }
};

export const updateAvatar = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: "No image file provided." });
    }

    const targetUserId = req.params.id || req.user.id;
    if (!isValidObjectId(targetUserId)) {
      return res.status(400).json({ message: "Invalid user ID format." });
    }

    if (req.user.role !== "admin" && req.user.id !== targetUserId) {
      return res
        .status(403)
        .json({ message: "Unauthorized to modify this profile." });
    }

    const exists = await User.exists({ _id: targetUserId, isDeleted: false });
    if (!exists) {
      return res
        .status(404)
        .json({ message: "User account profile not found." });
    }

    const uploadResult = await uploadBufferToCloudinary(
      req.file.buffer,
      "sspmc/avatars",
    );

    const updatedUser = await User.findByIdAndUpdate(
      targetUserId,
      { $set: { profilePic: uploadResult.secure_url } },
      { new: true, select: "profilePic" },
    ).lean();

    return res.status(200).json({
      message: "Avatar processed and uploaded successfully!",
      profilePic: updatedUser.profilePic,
    });
  } catch (error) {
    console.error("Critical Profile Picture Sync Crash:", error);
    return sendServerError(
      res,
      "Server exception handling image attachment update.",
      error,
    );
  }
};

// Performs a soft delete by flipping the isDeleted flag atomically
export const deleteUser = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid user ID format." });
    }

    // Protect against ID spoofing
    if (req.user.role !== "admin" && req.user.id !== id) {
      return res
        .status(403)
        .json({ message: "Unauthorized to modify this profile." });
    }

    const deletedUser = await User.findOneAndUpdate(
      { _id: id, isDeleted: false },
      { $set: { isDeleted: true } },
      { new: true },
    ).lean();

    if (!deletedUser) {
      return res.status(404).json({ message: "User not found." });
    }

    return res.status(200).json({ message: "Account deactivated." });
  } catch (error) {
    return sendServerError(res, "Deletion failed.", error);
  }
};
