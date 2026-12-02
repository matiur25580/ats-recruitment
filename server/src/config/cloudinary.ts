/*
 * LEARNING NOTE: Cloudinary SDK setup: reads cloud credentials from environment variables for private file storage.
 * Interview tip: describe the input, validation, side effects, and failure path.
 */
import { v2 as cloudinary } from 'cloudinary';
import dotenv from 'dotenv';

dotenv.config();

// Configure the SDK from deployment secrets; never hard-code API credentials in this repository.
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

export default cloudinary;
