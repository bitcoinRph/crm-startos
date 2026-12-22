CREATE EXTENSION IF NOT EXISTS unaccent;

CREATE FUNCTION crm_search_fold(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  RETURN lower(unaccent('unaccent'::regdictionary, $1));

CREATE FUNCTION crm_search_name() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  source jsonb := to_jsonb(NEW);
BEGIN
  NEW."searchName" := crm_search_fold(array_to_string(ARRAY(
    SELECT source ->> column_name
      FROM unnest(TG_ARGV) WITH ORDINALITY AS argument(column_name, position)
     ORDER BY position
  ), ' '));
  RETURN NEW;
END;
$$;

DROP TRIGGER crm_record_change ON "contact";
CREATE TRIGGER crm_record_change AFTER INSERT OR UPDATE OR DELETE ON "contact"
  FOR EACH ROW EXECUTE FUNCTION crm_record_change('updatedAt', 'lastActivityAt', 'enrichmentStatus', 'enrichedAt', 'enrichmentError', 'socialsCheckedAt', 'searchName');

DROP TRIGGER crm_record_change ON "company";
CREATE TRIGGER crm_record_change AFTER INSERT OR UPDATE OR DELETE ON "company"
  FOR EACH ROW EXECUTE FUNCTION crm_record_change('updatedAt', 'lastActivityAt', 'enrichmentStatus', 'enrichedAt', 'enrichmentError', 'searchName');

DROP TRIGGER crm_record_change ON "deal";
CREATE TRIGGER crm_record_change AFTER INSERT OR UPDATE OR DELETE ON "deal"
  FOR EACH ROW EXECUTE FUNCTION crm_record_change('updatedAt', 'lastActivityAt', 'stageChangedAt', 'baseAmount', 'baseCurrency', 'fxRate', 'fxRateAt', 'searchName');

ALTER TABLE "company" ADD COLUMN "searchName" TEXT;
ALTER TABLE "contact" ADD COLUMN "searchName" TEXT;
ALTER TABLE "deal" ADD COLUMN "searchName" TEXT;

CREATE TRIGGER crm_search_name BEFORE INSERT OR UPDATE OF "name", "searchName" ON "company"
  FOR EACH ROW EXECUTE FUNCTION crm_search_name('name');

CREATE TRIGGER crm_search_name BEFORE INSERT OR UPDATE OF "firstName", "lastName", "searchName" ON "contact"
  FOR EACH ROW EXECUTE FUNCTION crm_search_name('firstName', 'lastName');

CREATE TRIGGER crm_search_name BEFORE INSERT OR UPDATE OF "name", "searchName" ON "deal"
  FOR EACH ROW EXECUTE FUNCTION crm_search_name('name');

UPDATE "company" SET "searchName" = crm_search_fold("name");
UPDATE "contact" SET "searchName" = crm_search_fold(concat_ws(' ', "firstName", "lastName"));
UPDATE "deal" SET "searchName" = crm_search_fold("name");

CREATE INDEX "company_searchName_trgm_idx" ON "company" USING GIN ("searchName" gin_trgm_ops);
CREATE INDEX "contact_searchName_trgm_idx" ON "contact" USING GIN ("searchName" gin_trgm_ops);
CREATE INDEX "deal_searchName_trgm_idx" ON "deal" USING GIN ("searchName" gin_trgm_ops);
