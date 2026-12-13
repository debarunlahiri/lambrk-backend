import sharp from "sharp";
import { v4 as uuidv4 } from "uuid";
import { saveUpload } from "../../../config/storage";

interface ProcessImageResult {
  url: string;
  thumbnailUrl?: string;
  width: number;
  height: number;
  fileSize: number;
  isGif: boolean;
}

export class MediaService {
  async processImageUpload(
    file: Express.Multer.File,
    userId: string,
  ): Promise<ProcessImageResult> {
    const isGif = file.mimetype === "image/gif";
    const fileSize = file.size;

    // Get image metadata
    const metadata = await sharp(file.buffer).metadata();
    const width = metadata.width || 0;
    const height = metadata.height || 0;

    // Validate image dimensions
    if (width > 4096 || height > 4096) {
      throw new Error("Image dimensions must be 4096x4096 or smaller");
    }

    // Generate unique filenames
    const imageId = uuidv4();
    const extension = isGif ? "gif" : "jpg";
    let thumbnailUrl: string | undefined;

    // Process main image
    let processedImage: Buffer;
    if (isGif) {
      // For GIFs, keep original quality but optimize size
      processedImage = await sharp(file.buffer)
        .gif({
          colors: 256,
          dither: 1,
        })
        .toBuffer();
    } else {
      // For static images, convert to JPEG with optimization
      processedImage = await sharp(file.buffer)
        .jpeg({
          quality: 85,
          progressive: true,
          mozjpeg: true,
        })
        .toBuffer();
    }

    // Generate thumbnail for non-GIF images
    if (!isGif) {
      const thumbnailBuffer = await sharp(file.buffer)
        .resize(200, 200, {
          fit: "cover",
          position: "center",
        })
        .jpeg({
          quality: 80,
          progressive: true,
        })
        .toBuffer();

      thumbnailUrl = await saveUpload(
        "thumbnails",
        `${imageId}.jpg`,
        thumbnailBuffer,
      );
    }

    // Stored on this server's disk (served at /uploads)
    const imageUrl = await saveUpload(
      "images",
      `${imageId}.${extension}`,
      processedImage,
    );

    return {
      url: imageUrl,
      thumbnailUrl,
      width,
      height,
      fileSize,
      isGif,
    };
  }

  async validateImage(
    buffer: Buffer,
  ): Promise<{ isValid: boolean; error?: string }> {
    try {
      const metadata = await sharp(buffer).metadata();

      // Check if it's actually an image
      if (!metadata.format) {
        return { isValid: false, error: "Invalid file format" };
      }

      // Check supported formats
      const supportedFormats = ["jpeg", "jpg", "png", "gif", "webp"];
      if (!supportedFormats.includes(metadata.format.toLowerCase())) {
        return {
          isValid: false,
          error: `Unsupported format: ${metadata.format}. Supported formats: ${supportedFormats.join(", ")}`,
        };
      }

      // Check file size (already validated by multer, but double-check)
      if (buffer.length > 15 * 1024 * 1024) {
        return { isValid: false, error: "File size exceeds 15MB limit" };
      }

      // Check dimensions
      if (metadata.width && metadata.height) {
        if (metadata.width > 4096 || metadata.height > 4096) {
          return {
            isValid: false,
            error: `Image dimensions too large: ${metadata.width}x${metadata.height}. Maximum: 4096x4096`,
          };
        }

        if (metadata.width < 100 || metadata.height < 100) {
          return {
            isValid: false,
            error: `Image dimensions too small: ${metadata.width}x${metadata.height}. Minimum: 100x100`,
          };
        }
      }

      return { isValid: true };
    } catch (error) {
      return { isValid: false, error: "Invalid image file" };
    }
  }

  async generateImageVariants(
    buffer: Buffer,
    imageId: string,
  ): Promise<{
    original: string;
    medium: string;
    thumbnail: string;
  }> {
    const originalUrl = `https://cdn.lambrk.com/images/${imageId}.jpg`;
    const mediumUrl = `https://cdn.lambrk.com/medium/${imageId}.jpg`;
    const thumbnailUrl = `https://cdn.lambrk.com/thumbnails/${imageId}.jpg`;

    // Medium size (800px max dimension)
    const mediumBuffer = await sharp(buffer)
      .resize(800, 800, {
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: 85, progressive: true })
      .toBuffer();

    // Thumbnail (200px square)
    const thumbnailBuffer = await sharp(buffer)
      .resize(200, 200, {
        fit: "cover",
        position: "center",
      })
      .jpeg({ quality: 80 })
      .toBuffer();

    // In production, upload all variants to CDN
    // await Promise.all([
    //   this.uploadToCDN(buffer, originalUrl),
    //   this.uploadToCDN(mediumBuffer, mediumUrl),
    //   this.uploadToCDN(thumbnailBuffer, thumbnailUrl),
    // ]);

    return {
      original: originalUrl,
      medium: mediumUrl,
      thumbnail: thumbnailUrl,
    };
  }
}
