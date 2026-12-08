const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const supabaseSdk = require("@supabase/supabase-js");
const passportStorageModulePath = require.resolve("../services/passportStorage");
const originalCreateClient = supabaseSdk.createClient;
const {
  MAX_PASSPORT_SIZE_BYTES,
  PassportStorageError,
  deletePassportPhoto,
  downloadPassportPhoto,
  resolvePassportUrl,
  storePassportPhoto,
} = require(passportStorageModulePath);

const temporaryDirectory = fs.mkdtempSync(
  path.join(os.tmpdir(), "tlmps-passport-storage-"),
);
const originalEnvironment = {
  NODE_ENV: process.env.NODE_ENV,
  UPLOAD_DIR: process.env.UPLOAD_DIR,
  SUPABASE_URL: process.env.SUPABASE_URL,
  SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  SUPABASE_STORAGE_BUCKET: process.env.SUPABASE_STORAGE_BUCKET,
};

function restoreEnvironmentValue(name, value) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

async function main() {
  try {
    process.env.NODE_ENV = "test";
    process.env.UPLOAD_DIR = temporaryDirectory;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SECRET_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const bytes = Buffer.alloc(MAX_PASSPORT_SIZE_BYTES, 7);
    const localUrl = await storePassportPhoto(
      {
        buffer: bytes,
        size: bytes.length,
        originalname: "student-photo.jpg",
        mimetype: "image/jpeg",
      },
      "26001",
    );
    assert.match(localUrl, /^\/uploads\/[a-f0-9-]+\.jpg$/);
    assert.equal(await resolvePassportUrl(localUrl), localUrl);
    assert.deepEqual(await downloadPassportPhoto(localUrl), bytes);
    await deletePassportPhoto(localUrl);
    await assert.rejects(
      fs.promises.access(path.join(temporaryDirectory, path.basename(localUrl))),
      { code: "ENOENT" },
    );

    await assert.rejects(
      storePassportPhoto(
        {
          buffer: Buffer.alloc(MAX_PASSPORT_SIZE_BYTES + 1),
          size: MAX_PASSPORT_SIZE_BYTES + 1,
          originalname: "too-large.jpg",
          mimetype: "image/jpeg",
        },
        "26001",
      ),
      (error) =>
        error instanceof PassportStorageError &&
        error.message.includes("100 KB"),
    );
    await assert.rejects(
      storePassportPhoto(
        {
          buffer: Buffer.from("not an image"),
          size: 12,
          originalname: "not-an-image.jpg",
          mimetype: "application/octet-stream",
        },
        "26001",
      ),
      PassportStorageError,
    );

    let bucketSettings;
    let uploadedObject;
    let deletedObjects;
    supabaseSdk.createClient = () => ({
      storage: {
        async getBucket() {
          if (!bucketSettings) {
            return {
              data: null,
              error: { statusCode: "404", message: "bucket missing" },
            };
          }
          return { data: bucketSettings, error: null };
        },
        async createBucket(name, settings) {
          bucketSettings = { name, ...settings };
          return { data: bucketSettings, error: null };
        },
        from(bucketName) {
          assert.equal(bucketName, "student-passports");
          return {
            async upload(objectPath, body, options) {
              uploadedObject = { objectPath, body, options };
              return { error: null };
            },
            async createSignedUrl(objectPath, expiresIn) {
              return {
                data: {
                  signedUrl: `https://storage.example/${objectPath}?expires=${expiresIn}`,
                },
                error: null,
              };
            },
            async download(objectPath) {
              return {
                data: new Blob([uploadedObject.body]),
                error: null,
              };
            },
            async remove(objectPaths) {
              deletedObjects = objectPaths;
              return { error: null };
            },
          };
        },
      },
    });
    delete require.cache[passportStorageModulePath];
    const remoteStorage = require(passportStorageModulePath);
    process.env.SUPABASE_URL = "https://project.example";
    process.env.SUPABASE_SECRET_KEY = "test-secret-key";
    process.env.SUPABASE_STORAGE_BUCKET = "student-passports";
    const remoteUrl = await remoteStorage.storePassportPhoto(
      {
        buffer: Buffer.from("valid fake image"),
        size: 16,
        originalname: "student.webp",
        mimetype: "image/webp",
      },
      "26001",
    );
    assert.match(remoteUrl, /^supabase-storage:\/\/student-passports\/26001\//);
    assert.equal(bucketSettings.public, false);
    assert.equal(bucketSettings.fileSizeLimit, MAX_PASSPORT_SIZE_BYTES);
    assert.deepEqual(bucketSettings.allowedMimeTypes, [
      "image/jpeg",
      "image/png",
      "image/webp",
    ]);
    assert.equal(uploadedObject.options.upsert, false);
    assert.equal(uploadedObject.options.contentType, "image/webp");
    assert.match(
      await remoteStorage.resolvePassportUrl(remoteUrl),
      /^https:\/\/storage\.example\/26001\/.+\?expires=3600$/,
    );
    assert.deepEqual(
      await remoteStorage.downloadPassportPhoto(remoteUrl),
      Buffer.from("valid fake image"),
    );
    await remoteStorage.deletePassportPhoto(remoteUrl);
    assert.deepEqual(deletedObjects, [
      remoteUrl.replace("supabase-storage://student-passports/", ""),
    ]);

    process.env.NODE_ENV = "production";
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SECRET_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    await assert.rejects(
      storePassportPhoto(
        {
          buffer: Buffer.from("image"),
          size: 5,
          originalname: "student.png",
          mimetype: "image/png",
        },
        "26001",
      ),
      (error) =>
        error instanceof PassportStorageError &&
        error.message.includes(
          "configure server-side Supabase Storage credentials",
        ),
    );

    console.log("Passport storage tests passed.");
  } finally {
    for (const [name, value] of Object.entries(originalEnvironment)) {
      restoreEnvironmentValue(name, value);
    }
    supabaseSdk.createClient = originalCreateClient;
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
