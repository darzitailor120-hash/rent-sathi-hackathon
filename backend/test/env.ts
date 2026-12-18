// Point every test at the isolated test database before any app module loads.
process.loadEnvFile?.(new URL("../../.env", import.meta.url).pathname);
if (!process.env.TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL is not set");
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = "test";
process.env.MAIL_DIR = "./backend/.data/test-mail";
process.env.UPLOAD_DIR = "./backend/.data/test-uploads"; // keep test files out of backend/uploads
process.env.LOG_LEVEL = "silent";
