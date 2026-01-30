import mongoose from "mongoose";

const connectDB = async () => {
  try {
    mongoose.connection.once("connected", () =>
      console.log("✅ Database connected")
    );

    await mongoose.connect(`${process.env.MONGODB_URI}/quickgpt`);
  } catch (error) {
    console.error("❌ MongoDB error:", error.message);
  }
};

export default connectDB;
