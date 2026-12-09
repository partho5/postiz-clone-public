-- Audience info (TST-01): the caller's address, country and agent string on each tracker session, the phone's type,
-- screen and time zone on its device record, and the country on a sign-in session. All empty for existing rows.

-- AlterTable
ALTER TABLE "DeviceSession" ADD COLUMN     "country" TEXT;

-- AlterTable
ALTER TABLE "TrackerDevice" ADD COLUMN     "deviceType" TEXT,
ADD COLUMN     "screenWidth" INTEGER,
ADD COLUMN     "screenHeight" INTEGER,
ADD COLUMN     "densityDpi" INTEGER,
ADD COLUMN     "timeZone" TEXT;

-- AlterTable
ALTER TABLE "TrackerSession" ADD COLUMN     "ip" TEXT,
ADD COLUMN     "country" TEXT,
ADD COLUMN     "userAgent" TEXT;
