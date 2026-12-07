import passport from "passport";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import User from "../models/User.js";

// Use explicit GOOGLE_CALLBACK_URL if provided (full callback), otherwise
// build from BACKEND_URL (base) + callback path, with safe fallbacks.
const explicitCallback = process.env.GOOGLE_CALLBACK_URL?.replace(/\/$/, "");
const backendBase = (
  process.env.BACKEND_URL || `http://localhost:${process.env.PORT || 4000}`
).replace(/\/$/, "");
const CALLBACK_URL =
  explicitCallback || `${backendBase}/api/users/auth/google/callback`;

passport.use(
  new GoogleStrategy(
    {
      clientID: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      callbackURL: CALLBACK_URL,
      scope: ["profile", "email"],
    },
    async (accessToken, refreshToken, profile, done) => {
      try {
        const rawEmail = profile.emails?.[0]?.value;
        if (!rawEmail) {
          return done(
            new Error("Google account did not provide an email address."),
            null,
          );
        }

        const normalizedEmail = rawEmail.toLowerCase().trim();

        // Single indexed query matching either googleId or normalized email
        let user = await User.findOne({
          $or: [{ googleId: profile.id }, { email: normalizedEmail }],
        });

        if (user) {
          if (user.isDeleted) {
            return done(null, false, { message: "Account is deactivated." });
          }

          if (!user.googleId) {
            // Link Google account to existing local account
            user.googleId = profile.id;
            user.isVerified = true;
            await user.save();
          }
        } else {
          // Provision a brand new OAuth account
          user = new User({
            firstname: profile.name?.givenName || "Firstname",
            lastname: profile.name?.familyName || "Lastname",
            email: normalizedEmail,
            googleId: profile.id,
            authProvider: "google",
            isVerified: true, // Google already verified this email address
            role: "user",
          });
          await user.save();
        }

        return done(null, user);
      } catch (error) {
        return done(error, null);
      }
    },
  ),
);
