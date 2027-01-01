ALTER TABLE "BrandReviewPolicy"
  ADD COLUMN "additionalReviewerIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "additionalFinalIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "clientFirst" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "BrandReviewPlan"
  ADD COLUMN "firstReviewerId" TEXT;
