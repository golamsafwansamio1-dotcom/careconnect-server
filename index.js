const express = require("express");
const { MongoClient, ObjectId } = require("mongodb");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { OAuth2Client } = require("google-auth-library");

require("dotenv").config();

const app = express();

const googleClient = new OAuth2Client(
  process.env.GOOGLE_CLIENT_ID
);

// Middleware
app.use(
  cors({
    origin: process.env.CLIENT_URL,
  })
);

app.use(express.json());

// MongoDB Connection
const client = new MongoClient(process.env.MONGODB_URI);

// Verify JWT Token
function verifyToken(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      message: "Login required",
    });
  }

  const token = authHeader.split(" ")[1];

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    req.userId = decoded.userId;

    next();
  } catch (error) {
    return res.status(401).json({
      message: "Invalid or expired token",
    });
  }
}

async function run() {
  try {
    await client.connect();

    const db = client.db(process.env.DB_NAME);

    const eventsCollection = db.collection("events");
    const usersCollection = db.collection("users");
    const joinedEventsCollection = db.collection("joinedEvents");

    // Unique Indexes
    await usersCollection.createIndex(
      { email: 1 },
      { unique: true }
    );

    await joinedEventsCollection.createIndex(
      { userId: 1, eventId: 1 },
      { unique: true }
    );

    console.log("MongoDB Connected!");

    // Home API
    app.get("/", (req, res) => {
      res.send("CareConnect Server is Running!");
    });

    // Get All Events
    app.get("/events", async (req, res) => {
      try {
        const events = await eventsCollection.find().toArray();

        res.status(200).json(events);
      } catch (error) {
        console.error(error);

        res.status(500).json({
          message: "Failed to get events",
        });
      }
    });

    // Create Event
    app.post("/events", verifyToken, async (req, res) => {
      try {
        const newEvent = req.body;

        const result = await eventsCollection.insertOne({
          ...newEvent,
          createdBy: req.userId,
          createdAt: new Date(),
        });

        res.status(201).json({
          message: "Event created successfully",
          insertedId: result.insertedId,
        });
      } catch (error) {
        console.error(error);

        res.status(500).json({
          message: "Failed to create event",
        });
      }
    });

    // Get My Events
    app.get("/events/my-events", verifyToken, async (req, res) => {
      try {
        const events = await eventsCollection
          .find({ createdBy: req.userId })
          .sort({ createdAt: -1 })
          .toArray();

        res.status(200).json(events);
      } catch (error) {
        console.error(error);

        res.status(500).json({
          message: "Failed to get your events",
        });
      }
    });

    // Edit My Event
    app.put("/events/:id", verifyToken, async (req, res) => {
      try {
        const { id } = req.params;

        if (!ObjectId.isValid(id)) {
          return res.status(400).json({
            message: "Invalid event ID",
          });
        }

        const allowedFields = [
          "title",
          "description",
          "location",
          "eventDate",
          "eventType",
          "imageUrl",
        ];

        const updateData = {};

        for (const field of allowedFields) {
          if (req.body[field] !== undefined) {
            updateData[field] = req.body[field];
          }
        }

        if (Object.keys(updateData).length === 0) {
          return res.status(400).json({
            message: "No event information provided to update",
          });
        }

        // Only the event creator can edit it
        const result = await eventsCollection.updateOne(
          {
            _id: new ObjectId(id),
            createdBy: req.userId,
          },
          {
            $set: {
              ...updateData,
              updatedAt: new Date(),
            },
          }
        );

        if (result.matchedCount === 0) {
          return res.status(404).json({
            message: "Event not found or you do not own this event",
          });
        }

        const updatedEvent = await eventsCollection.findOne({
          _id: new ObjectId(id),
          createdBy: req.userId,
        });

        res.status(200).json({
          message: "Event updated successfully",
          event: updatedEvent,
        });
      } catch (error) {
        console.error("Edit event error:", error);

        res.status(500).json({
          message: "Failed to update event",
        });
      }
    });

    // Delete My Event
    app.delete("/events/:id", verifyToken, async (req, res) => {
      try {
        const { id } = req.params;

        if (!ObjectId.isValid(id)) {
          return res.status(400).json({
            message: "Invalid event ID",
          });
        }

        // Only the event creator can delete it
        const result = await eventsCollection.deleteOne({
          _id: new ObjectId(id),
          createdBy: req.userId,
        });

        if (result.deletedCount === 0) {
          return res.status(404).json({
            message: "Event not found or you do not own this event",
          });
        }

        // Delete join records connected to this event
        await joinedEventsCollection.deleteMany({
          eventId: id,
        });

        res.status(200).json({
          message: "Event deleted successfully",
        });
      } catch (error) {
        console.error("Delete event error:", error);

        res.status(500).json({
          message: "Failed to delete event",
        });
      }
    });

    // Join Event
    app.post("/events/:id/join", verifyToken, async (req, res) => {
      try {
        const { id } = req.params;

        if (!ObjectId.isValid(id)) {
          return res.status(400).json({
            message: "Invalid event ID",
          });
        }

        const event = await eventsCollection.findOne({
          _id: new ObjectId(id),
        });

        if (!event) {
          return res.status(404).json({
            message: "Event not found",
          });
        }

        const result = await joinedEventsCollection.insertOne({
          userId: req.userId,
          eventId: id,
          joinedAt: new Date(),
        });

        res.status(201).json({
          message: "Successfully joined the event",
          joinedEventId: result.insertedId,
        });
      } catch (error) {
        if (error.code === 11000) {
          return res.status(409).json({
            message: "You have already joined this event",
          });
        }

        console.error(error);

        res.status(500).json({
          message: "Failed to join event",
        });
      }
    });

    // Get My Joined Events
    app.get("/my-joined-events", verifyToken, async (req, res) => {
      try {
        const joinedEvents = await joinedEventsCollection
          .find({ userId: req.userId })
          .toArray();

        const eventIds = joinedEvents
          .filter((item) => ObjectId.isValid(item.eventId))
          .map((item) => new ObjectId(item.eventId));

        const events = await eventsCollection
          .find({
            _id: { $in: eventIds },
          })
          .toArray();

        res.status(200).json(events);
      } catch (error) {
        console.error(error);

        res.status(500).json({
          message: "Failed to get joined events",
        });
      }
    });

    // Leave Event
    app.delete("/events/:id/leave", verifyToken, async (req, res) => {
      try {
        const { id } = req.params;

        if (!ObjectId.isValid(id)) {
          return res.status(400).json({
            message: "Invalid event ID",
          });
        }

        const result = await joinedEventsCollection.deleteOne({
          userId: req.userId,
          eventId: id,
        });

        if (result.deletedCount === 0) {
          return res.status(404).json({
            message: "You have not joined this event",
          });
        }

        res.status(200).json({
          message: "You left the event successfully",
        });
      } catch (error) {
        console.error("Leave event error:", error);

        res.status(500).json({
          message: "Failed to leave event",
        });
      }
    });

    // Get User Profile
    app.get("/profile", verifyToken, async (req, res) => {
      try {
        if (!ObjectId.isValid(req.userId)) {
          return res.status(400).json({
            message: "Invalid user ID",
          });
        }

        const user = await usersCollection.findOne(
          { _id: new ObjectId(req.userId) },
          {
            projection: {
              password: 0,
            },
          }
        );

        if (!user) {
          return res.status(404).json({
            message: "User not found",
          });
        }

        res.status(200).json(user);
      } catch (error) {
        console.error(error);

        res.status(500).json({
          message: "Failed to get profile",
        });
      }
    });

    // Update User Profile
    app.put("/profile", verifyToken, async (req, res) => {
      try {
        const { name } = req.body;

        if (typeof name !== "string" || !name.trim()) {
          return res.status(400).json({
            message: "Name is required",
          });
        }

        if (name.trim().length > 50) {
          return res.status(400).json({
            message: "Name cannot exceed 50 characters",
          });
        }

        if (!ObjectId.isValid(req.userId)) {
          return res.status(400).json({
            message: "Invalid user ID",
          });
        }

        const result = await usersCollection.updateOne(
          { _id: new ObjectId(req.userId) },
          {
            $set: {
              name: name.trim(),
              updatedAt: new Date(),
            },
          }
        );

        if (result.matchedCount === 0) {
          return res.status(404).json({
            message: "User not found",
          });
        }

        const updatedUser = await usersCollection.findOne(
          { _id: new ObjectId(req.userId) },
          {
            projection: {
              password: 0,
            },
          }
        );

        res.status(200).json({
          message: "Profile updated successfully",
          user: updatedUser,
        });
      } catch (error) {
        console.error(error);

        res.status(500).json({
          message: "Failed to update profile",
        });
      }
    });

    // Signup API
    app.post("/signup", async (req, res) => {
      try {
        const { name, email, password } = req.body;

        if (!name || !email || !password) {
          return res.status(400).json({
            message: "Name, email and password are required",
          });
        }

        const normalizedEmail = email.trim().toLowerCase();

        if (password.length < 8) {
          return res.status(400).json({
            message: "Password must be at least 8 characters",
          });
        }

        const existingUser = await usersCollection.findOne({
          email: normalizedEmail,
        });

        if (existingUser) {
          return res.status(409).json({
            message: "Email already registered",
          });
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        const newUser = {
          name: name.trim(),
          email: normalizedEmail,
          password: hashedPassword,
          provider: "email",
          picture: "",
          createdAt: new Date(),
        };

        const result = await usersCollection.insertOne(newUser);

        const token = jwt.sign(
          { userId: result.insertedId.toString() },
          process.env.JWT_SECRET,
          { expiresIn: "7d" }
        );

        res.status(201).json({
          message: "Signup successful",
          token,
          user: {
            id: result.insertedId.toString(),
            name: newUser.name,
            email: newUser.email,
            picture: newUser.picture,
          },
        });
      } catch (error) {
        console.error(error);

        if (error.code === 11000) {
          return res.status(409).json({
            message: "Email already registered",
          });
        }

        res.status(500).json({
          message: "Signup failed",
        });
      }
    });

    // Login API
    app.post("/login", async (req, res) => {
      try {
        const { email, password } = req.body;

        if (!email || !password) {
          return res.status(400).json({
            message: "Email and password are required",
          });
        }

        const normalizedEmail = email.trim().toLowerCase();

        const user = await usersCollection.findOne({
          email: normalizedEmail,
        });

        if (!user || !user.password) {
          return res.status(401).json({
            message: "Invalid email or password",
          });
        }

        const isPasswordCorrect = await bcrypt.compare(
          password,
          user.password
        );

        if (!isPasswordCorrect) {
          return res.status(401).json({
            message: "Invalid email or password",
          });
        }

        const token = jwt.sign(
          { userId: user._id.toString() },
          process.env.JWT_SECRET,
          { expiresIn: "7d" }
        );

        res.status(200).json({
          message: "Login successful",
          token,
          user: {
            id: user._id.toString(),
            name: user.name,
            email: user.email,
            picture: user.picture || "",
          },
        });
      } catch (error) {
        console.error(error);

        res.status(500).json({
          message: "Login failed",
        });
      }
    });

    // Google Login API
    app.post("/auth/google", async (req, res) => {
      try {
        const { credential } = req.body;

        if (!credential) {
          return res.status(400).json({
            message: "Google credential missing",
          });
        }

        const ticket = await googleClient.verifyIdToken({
          idToken: credential,
          audience: process.env.GOOGLE_CLIENT_ID,
        });

        const payload = ticket.getPayload();

        if (
          !payload ||
          !payload.email ||
          payload.email_verified !== true
        ) {
          return res.status(401).json({
            message: "Invalid Google account",
          });
        }

        const email = payload.email.trim().toLowerCase();

        let user = await usersCollection.findOne({ email });

        if (!user) {
          const newUser = {
            name: payload.name || "Google User",
            email,
            googleId: payload.sub,
            picture: payload.picture || "",
            provider: "google",
            createdAt: new Date(),
          };

          const result = await usersCollection.insertOne(newUser);

          user = {
            ...newUser,
            _id: result.insertedId,
          };
        } else {
          const updateData = {
            googleId: payload.sub,
            picture: payload.picture || user.picture || "",
          };

          if (!user.provider) {
            updateData.provider = "google";
          }

          await usersCollection.updateOne(
            { _id: user._id },
            {
              $set: updateData,
            }
          );

          user = await usersCollection.findOne({
            _id: user._id,
          });
        }

        const token = jwt.sign(
          { userId: user._id.toString() },
          process.env.JWT_SECRET,
          { expiresIn: "7d" }
        );

        res.status(200).json({
          message: "Google login successful",
          token,
          user: {
            id: user._id.toString(),
            name: user.name,
            email: user.email,
            picture: user.picture || "",
          },
        });
      } catch (error) {
        console.error("Google login error:", error);

        res.status(401).json({
          message: "Google login failed",
        });
      }
    });

    // Start Server
    app.listen(process.env.PORT || 5000, () => {
      console.log(
        `Server running on port ${process.env.PORT || 5000}`
      );
    });
  } catch (error) {
    console.error("Server Error:", error);
  }
}

run();