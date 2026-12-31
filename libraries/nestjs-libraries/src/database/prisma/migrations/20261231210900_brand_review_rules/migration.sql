-- CreateEnum
CREATE TYPE "BrandReviewRule" AS ENUM ('MANUAL', 'MANAGER', 'OWNER', 'CLIENT', 'FLEX');

-- CreateEnum
CREATE TYPE "BrandReviewStage" AS ENUM ('WAITING_CLIENT', 'WAITING_OWNER', 'CHANGES', 'HELD', 'EXPIRED', 'VALIDATING', 'NEEDS_ATTENTION', 'SCHEDULED');

-- CreateTable
CREATE TABLE "BrandReviewPolicy" (
    "profileId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "rule" "BrandReviewRule" NOT NULL,
    "reviewerId" TEXT,
    "finalId" TEXT,
    "revision" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BrandReviewPolicy_pkey" PRIMARY KEY ("profileId")
);

-- CreateTable
CREATE TABLE "BrandReviewPlan" (
    "postId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "revision" TEXT NOT NULL,
    "binding" TEXT NOT NULL,
    "route" "BrandReviewRule" NOT NULL,
    "stage" "BrandReviewStage" NOT NULL,
    "sequence" INTEGER NOT NULL,
    "operatorId" TEXT,
    "reviewLinkId" TEXT,
    "slot" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BrandReviewPlan_pkey" PRIMARY KEY ("postId")
);

-- CreateIndex
CREATE INDEX "BrandReviewPolicy_organizationId_idx" ON "BrandReviewPolicy"("organizationId");

-- CreateIndex
CREATE INDEX "BrandReviewPlan_organizationId_profileId_idx" ON "BrandReviewPlan"("organizationId", "profileId");

-- AddForeignKey
ALTER TABLE "BrandReviewPolicy" ADD CONSTRAINT "BrandReviewPolicy_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BrandReviewPlan" ADD CONSTRAINT "BrandReviewPlan_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE;
