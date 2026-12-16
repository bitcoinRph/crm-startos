CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- CreateIndex
CREATE INDEX "company_name_trgm_idx" ON "company" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "company_domain_trgm_idx" ON "company" USING GIN ("domain" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "contact_firstName_trgm_idx" ON "contact" USING GIN ("firstName" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "contact_lastName_trgm_idx" ON "contact" USING GIN ("lastName" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "contact_email_trgm_idx" ON "contact" USING GIN ("email" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "deal_name_trgm_idx" ON "deal" USING GIN ("name" gin_trgm_ops);

