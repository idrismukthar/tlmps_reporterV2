const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");
const { createClient } = require("@supabase/supabase-js");

const MAX_PASSPORT_SIZE_BYTES = 100 * 1024;
const DEFAULT_BUCKET = "student-passports";
const STORAGE_REFERENCE_PREFIX = "supabase-storage://";
const CONTENT_TYPES = new Map([
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".png", "image/png"],
  [".webp", "image/webp"],
]);

let client;
let cachedBucket;

class PassportStorageError extends Error {
  constructor(message) {
    super(message);
    this.name = "PassportStorageError";
  }
}

function getBucketName() {
  return process.env.SUPABASE_STORAGE_BUCKET || DEFAULT_BUCKET;
}

function getClient() {
  if (client) return client;
  const url = process.env.SUPABASE_URL;
  const key =
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new PassportStorageError(
      "Passport storage is not configured. Set SUPABASE_URL and a server-side Supabase secret key.",
    );
  }

  client = createClient(url, key, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
  return client;
}

async function ensureBucket(storageClient, bucketName) {
  if (cachedBucket === bucketName) return;

  const { data: bucket, error: getError } =
    await storageClient.storage.getBucket(bucketName);
  if (bucket) {
    if (bucket.public) {
      throw new PassportStorageError(
        `The Supabase passport bucket "${bucketName}" must be private.`,
      );
    }

    const bucketSettings = {
      public: false,
      fileSizeLimit: MAX_PASSPORT_SIZE_BYTES,
      allowedMimeTypes: [...new Set(CONTENT_TYPES.values())],
    };
    const currentAllowedTypes = bucket.allowed_mime_types || [];
    const restrictionsNeedUpdate =
      Number(bucket.file_size_limit) !== MAX_PASSPORT_SIZE_BYTES ||
      bucketSettings.allowedMimeTypes.some(
        (contentType) => !currentAllowedTypes.includes(contentType),
      ) ||
      currentAllowedTypes.some(
        (contentType) => !bucketSettings.allowedMimeTypes.includes(contentType),
      );
    if (restrictionsNeedUpdate) {
      const { error: updateError } = await storageClient.storage.updateBucket(
        bucketName,
        bucketSettings,
      );
      if (updateError) {
        throw new PassportStorageError(
          `Could not apply passport bucket upload restrictions: ${updateError.message}`,
        );
      }
    }
    cachedBucket = bucketName;
    return;
  }

  if (getError && String(getError.statusCode) !== "404") {
    throw new PassportStorageError(
      `Could not verify the Supabase passport bucket: ${getError.message}`,
    );
  }

  const { error: createError } = await storageClient.storage.createBucket(
    bucketName,
    {
      public: false,
      fileSizeLimit: MAX_PASSPORT_SIZE_BYTES,
      allowedMimeTypes: [...new Set(CONTENT_TYPES.values())],
    },
  );
  if (createError) {
    const { data: existingBucket, error: verifyError } =
      await storageClient.storage.getBucket(bucketName);
    if (!existingBucket) {
      throw new PassportStorageError(
        `Could not create or verify the Supabase passport bucket: ${
          verifyError?.message || createError.message
        }`,
      );
    }
    return ensureBucket(storageClient, bucketName);
  }

  cachedBucket = bucketName;
}

function parseStorageReference(value) {
  if (typeof value !== "string" || !value.startsWith(STORAGE_REFERENCE_PREFIX)) {
    return null;
  }

  const reference = value.slice(STORAGE_REFERENCE_PREFIX.length);
  const separator = reference.indexOf("/");
  if (separator <= 0 || separator === reference.length - 1) {
    throw new PassportStorageError("The stored passport reference is invalid.");
  }
  return {
    bucket: reference.slice(0, separator),
    objectPath: reference.slice(separator + 1),
  };
}

async function storePassportPhoto(file, admissionNo) {
  if (!file) return null;
  if (file.size > MAX_PASSPORT_SIZE_BYTES) {
    throw new PassportStorageError("Passport photos must be no larger than 100 KB.");
  }

  const extension = path.extname(file.originalname || "").toLowerCase();
  const contentType = CONTENT_TYPES.get(extension);
  if (!contentType || file.mimetype !== contentType) {
    throw new PassportStorageError(
      "Passport photos must be JPEG, PNG, or WebP images.",
    );
  }

  const storageConfigured =
    Boolean(process.env.SUPABASE_URL) &&
    Boolean(
      process.env.SUPABASE_SECRET_KEY ||
        process.env.SUPABASE_SERVICE_ROLE_KEY,
    );
  if (!storageConfigured) {
    if (process.env.NODE_ENV === "production") {
      throw new PassportStorageError(
        "Passport uploads are unavailable: configure server-side Supabase Storage credentials.",
      );
    }

    const uploadDirectory = process.env.UPLOAD_DIR
      ? path.resolve(process.env.UPLOAD_DIR)
      : path.resolve(__dirname, "../public/uploads");
    await fs.promises.mkdir(uploadDirectory, { recursive: true });
    const filename = `${randomUUID()}${extension}`;
    await fs.promises.writeFile(path.join(uploadDirectory, filename), file.buffer);
    return `/uploads/${filename}`;
  }

  const storageClient = getClient();
  const bucketName = getBucketName();
  await ensureBucket(storageClient, bucketName);

  const objectPath = `${admissionNo}/${randomUUID()}${extension}`;
  const { error } = await storageClient.storage
    .from(bucketName)
    .upload(objectPath, file.buffer, {
      cacheControl: "3600",
      contentType,
      upsert: false,
    });
  if (error) {
    throw new PassportStorageError(
      `Passport photo upload failed: ${error.message}`,
    );
  }

  return `${STORAGE_REFERENCE_PREFIX}${bucketName}/${objectPath}`;
}

async function resolvePassportUrl(value) {
  if (!value) return null;
  const reference = parseStorageReference(value);
  if (!reference) return value;

  const { data, error } = await getClient()
    .storage.from(reference.bucket)
    .createSignedUrl(reference.objectPath, 60 * 60);
  if (error) {
    throw new PassportStorageError(
      `Could not create a temporary passport image URL: ${error.message}`,
    );
  }
  if (!data?.signedUrl) {
    throw new PassportStorageError(
      "Supabase did not return a signed passport image URL.",
    );
  }
  return data.signedUrl;
}

async function downloadPassportPhoto(value) {
  if (!value) return null;
  const reference = parseStorageReference(value);
  if (!reference) {
    if (!value.startsWith("/uploads/")) return null;
    const uploadDirectory = process.env.UPLOAD_DIR
      ? path.resolve(process.env.UPLOAD_DIR)
      : path.resolve(__dirname, "../public/uploads");
    const filename = path.basename(value);
    const filePath = path.resolve(uploadDirectory, filename);
    if (!filePath.startsWith(`${uploadDirectory}${path.sep}`)) {
      throw new PassportStorageError("The stored passport path is invalid.");
    }
    try {
      return await fs.promises.readFile(filePath);
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  }

  const { data, error } = await getClient()
    .storage.from(reference.bucket)
    .download(reference.objectPath);
  if (error) {
    throw new PassportStorageError(
      `Could not download the passport photo: ${error.message}`,
    );
  }
  return Buffer.from(await data.arrayBuffer());
}

async function deletePassportPhoto(value) {
  if (!value) return;
  const reference = parseStorageReference(value);
  if (!reference) {
    if (!value.startsWith("/uploads/")) return;
    const uploadDirectory = process.env.UPLOAD_DIR
      ? path.resolve(process.env.UPLOAD_DIR)
      : path.resolve(__dirname, "../public/uploads");
    const filename = path.basename(value);
    const filePath = path.resolve(uploadDirectory, filename);
    if (!filePath.startsWith(`${uploadDirectory}${path.sep}`)) {
      throw new PassportStorageError("The stored passport path is invalid.");
    }
    try {
      await fs.promises.unlink(filePath);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    return;
  }

  const { error } = await getClient()
    .storage.from(reference.bucket)
    .remove([reference.objectPath]);
  if (error) {
    throw new PassportStorageError(
      `Could not remove the replaced passport photo: ${error.message}`,
    );
  }
}

module.exports = {
  MAX_PASSPORT_SIZE_BYTES,
  PassportStorageError,
  deletePassportPhoto,
  downloadPassportPhoto,
  resolvePassportUrl,
  storePassportPhoto,
};
