import mongoose from "mongoose";
import Service from "../models/Services.js";
import { uploadBufferToCloudinary } from "../utils/cloudinaryUpload.js";

const ALLOWED_CATEGORIES = new Set(["hospital", "restaurant", "park"]);
const MAX_AUDIT_ENTRIES = 20;

const isValidObjectId = (id) => mongoose.Types.ObjectId.isValid(id);

const isSafeHttpUrl = (value) => {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
};

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const sendServerError = (res, message, error) => {
  const payload = { message };
  if (process.env.NODE_ENV !== "production" && error?.message) {
    payload.error = error.message;
  }
  return res.status(500).json(payload);
};

// Create a new service entry (Hospital, Restaurant, or Park)
export const createService = async (req, res) => {
  try {
    const { name, category, imageUrl, address, latitude, longitude, rating } =
      req.body;

    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof address !== "string" ||
      !address.trim() ||
      typeof category !== "string" ||
      !category.trim()
    ) {
      return res
        .status(400)
        .json({ message: "Name, category, and address are required." });
    }

    const normalizedCategory = category.toLowerCase().trim();
    if (!ALLOWED_CATEGORIES.has(normalizedCategory)) {
      return res.status(400).json({
        message:
          "Invalid category. Allowed values: hospital, restaurant, park.",
      });
    }

    if (!req.file) {
      if (!isSafeHttpUrl(imageUrl)) {
        return res.status(400).json({
          message: "A valid http or https imageUrl or image file is required.",
        });
      }
    }

    // Compute folder location strictly from allowlisted category
    const folderMapping = `${normalizedCategory}s`;

    // Upload file to Cloudinary if present, otherwise honor a validated URL
    const imageUpload = req.file
      ? (
          await uploadBufferToCloudinary(
            req.file.buffer,
            `sspmc/${folderMapping}`,
          )
        ).secure_url
      : null;

    const parsedLat =
      latitude !== undefined && latitude !== "" ? Number(latitude) : undefined;
    const parsedLng =
      longitude !== undefined && longitude !== ""
        ? Number(longitude)
        : undefined;
    const parsedRating =
      rating !== undefined && rating !== "" ? Number(rating) : 0;

    // Structure location data safely from incoming inputs
    const location = {
      address: address.trim(),
      coordinates: {
        latitude: Number.isFinite(parsedLat) ? parsedLat : undefined,
        longitude: Number.isFinite(parsedLng) ? parsedLng : undefined,
      },
    };

    const newService = new Service({
      name: name.trim(),
      category: normalizedCategory,
      imageUrl: imageUpload ? null : imageUrl.trim(),
      imageUpload,
      location,
      rating: Number.isFinite(parsedRating) ? parsedRating : 0,
      createdBy: req.user.id, // Extracted directly from authenticate middleware JWT
    });

    await newService.save();
    return res
      .status(201)
      .json({ message: "Service added successfully.", service: newService });
  } catch (error) {
    if (error.name === "ValidationError") {
      return res.status(400).json({ message: error.message });
    }
    return sendServerError(res, "Failed to add service.", error);
  }
};

// Fetch a single service entry by its unique database ID
export const getServiceById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid service ID format." });
    }

    const service = await Service.findById(id)
      .populate("createdBy", "firstname lastname email")
      .lean();

    if (!service) {
      return res.status(404).json({ message: "Service entry not found." });
    }

    return res.status(200).json(service);
  } catch (error) {
    return sendServerError(
      res,
      "Failed to retrieve service record details.",
      error,
    );
  }
};

// Fetch service entries with optional filtering, sorting, and pagination
export const getAllServices = async (req, res) => {
  try {
    const { category, createdBy, search, populate, page, limit } = req.query;
    const filter = {};

    if (category !== undefined && category !== "") {
      if (typeof category !== "string") {
        return res.status(400).json({ message: "Invalid category parameter." });
      }
      const normalizedCategory = category.toLowerCase().trim();
      if (!ALLOWED_CATEGORIES.has(normalizedCategory)) {
        return res.status(400).json({ message: "Invalid category filter." });
      }
      filter.category = normalizedCategory;
    }

    if (createdBy !== undefined && createdBy !== "") {
      if (typeof createdBy !== "string" || !isValidObjectId(createdBy)) {
        return res.status(400).json({ message: "Invalid createdBy ID." });
      }
      filter.createdBy = createdBy;
    }

    if (typeof search === "string" && search.trim()) {
      const trimmedSearch = search.trim().slice(0, 100);
      filter.name = { $regex: escapeRegex(trimmedSearch), $options: "i" };
    }

    let query = Service.find(filter)
      .select(
        "name category imageUrl imageUpload location rating createdBy createdAt updatedAt",
      )
      .sort({ createdAt: -1 });

    if (populate === "true") {
      query = query.populate("createdBy", "firstname lastname email");
    }

    if (page !== undefined || limit !== undefined) {
      const pageNum = Math.max(1, parseInt(page, 10) || 1);
      const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
      query = query.skip((pageNum - 1) * limitNum).limit(limitNum);
    }

    const services = await query.lean();
    return res.status(200).json(services);
  } catch (error) {
    return sendServerError(res, "Failed to fetch services.", error);
  }
};

// Updates an existing service listing (Open to all registered community members and admins)
export const updateService = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid service ID format." });
    }

    const { name, category, imageUrl, address, latitude, longitude, rating } =
      req.body;

    // Validate category before any upload or DB mutation
    let nextCategory;
    if (
      typeof category === "string" &&
      category.trim() !== "" &&
      category !== "undefined"
    ) {
      nextCategory = category.toLowerCase().trim();
      if (!ALLOWED_CATEGORIES.has(nextCategory)) {
        return res.status(400).json({
          message:
            "Invalid category. Allowed values: hospital, restaurant, park.",
        });
      }
    }

    // Validate imageUrl before DB mutation when replacing via URL
    if (
      !req.file &&
      typeof imageUrl === "string" &&
      imageUrl.trim() !== "" &&
      imageUrl !== "undefined"
    ) {
      if (!isSafeHttpUrl(imageUrl)) {
        return res
          .status(400)
          .json({ message: "Image URL must be a valid http or https URL." });
      }
    }

    // Fetch the targeted service record
    const service = await Service.findById(id);
    if (!service) {
      return res.status(404).json({ message: "Service entry not found." });
    }

    // Handle conditional image variations safely
    if (req.file) {
      const finalCategory = nextCategory || service.category;
      const folderMapping = ALLOWED_CATEGORIES.has(finalCategory)
        ? `${finalCategory}s`
        : "general";

      service.imageUpload = (
        await uploadBufferToCloudinary(req.file.buffer, `sspmc/${folderMapping}`)
      ).secure_url;
      service.imageUrl = null;
    } else if (
      typeof imageUrl === "string" &&
      imageUrl.trim() !== "" &&
      imageUrl !== "undefined"
    ) {
      service.imageUrl = imageUrl.trim();
      service.imageUpload = null; // Explicitly clear out old file references
    }

    if (typeof name === "string" && name.trim() !== "" && name !== "undefined") {
      service.name = name.trim();
    }

    if (nextCategory) {
      service.category = nextCategory;
    }

    if (
      rating !== undefined &&
      rating !== null &&
      rating !== "undefined" &&
      rating !== ""
    ) {
      const parsedRating = Number(rating);
      if (Number.isFinite(parsedRating)) {
        service.rating = parsedRating;
      }
    }

    if (
      typeof address === "string" &&
      address.trim() !== "" &&
      address !== "undefined"
    ) {
      service.location.address = address.trim();
    }

    if (
      latitude !== undefined &&
      latitude !== null &&
      latitude !== "undefined" &&
      latitude !== ""
    ) {
      const parsedLat = Number(latitude);
      const fallbackLat = parseFloat(
        latitude.toString().replace(/[^\d.-]/g, ""),
      );
      if (Number.isFinite(parsedLat)) {
        service.location.coordinates.latitude = parsedLat;
      } else if (Number.isFinite(fallbackLat)) {
        service.location.coordinates.latitude = fallbackLat;
      }
    }

    if (
      longitude !== undefined &&
      longitude !== null &&
      longitude !== "undefined" &&
      longitude !== ""
    ) {
      const parsedLng = Number(longitude);
      const fallbackLng = parseFloat(
        longitude.toString().replace(/[^\d.-]/g, ""),
      );
      if (Number.isFinite(parsedLng)) {
        service.location.coordinates.longitude = parsedLng;
      } else if (Number.isFinite(fallbackLng)) {
        service.location.coordinates.longitude = fallbackLng;
      }
    }

    // Audit Trail: Track the user ID making this modification, capped to last 20 entries
    service.updatedBy.push({
      userId: req.user.id,
      updatedAt: new Date(),
    });
    if (service.updatedBy.length > MAX_AUDIT_ENTRIES) {
      service.updatedBy = service.updatedBy.slice(-MAX_AUDIT_ENTRIES);
    }

    const savedService = await service.save();
    await savedService.populate("updatedBy.userId", "firstname lastname email");

    return res.status(200).json({
      message: "Service Profile Updated Successfully!",
      service: savedService,
    });
  } catch (error) {
    if (error.name === "ValidationError") {
      return res.status(400).json({ message: error.message });
    }
    return sendServerError(res, "Failed to update service profile.", error);
  }
};

// Delete a service entry (Creator or Admin only)
export const deleteService = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid service ID format." });
    }

    if (req.user.role === "admin") {
      const deleted = await Service.findByIdAndDelete(id).lean();
      if (!deleted) {
        return res.status(404).json({ message: "Service not found." });
      }
      return res.status(200).json({ message: "Service deleted successfully." });
    }

    const deletedByOwner = await Service.findOneAndDelete({
      _id: id,
      createdBy: req.user.id,
    }).lean();

    if (!deletedByOwner) {
      const exists = await Service.exists({ _id: id });
      if (exists) {
        return res.status(403).json({
          message:
            "Access Denied. Only the service creator or district administrators can remove listings.",
        });
      }
      return res.status(404).json({ message: "Service not found." });
    }

    return res.status(200).json({ message: "Service deleted successfully." });
  } catch (error) {
    return sendServerError(res, "Failed to delete service.", error);
  }
};
