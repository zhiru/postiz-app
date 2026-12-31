-- One-time maintenance operation. Invoke inside a SERIALIZABLE transaction
-- with writers stopped and the two session-local input tables documented in
-- the deployment runbook. Profile IDs, content, credentials and roles stay put.
-- In reverse mode the source and destination below are inverted by this script.
SET LOCAL lock_timeout = '4s';
SET LOCAL statement_timeout = '150s';
SELECT pg_advisory_xact_lock(6123101);
LOCK TABLE "Profile", "Organization", "UserOrganization", "ProfileMember", "Post", "Media",
  "Integration", "BrandReviewPolicy", "BrandReviewPlan" IN SHARE ROW EXCLUSIVE MODE;

CREATE TEMP TABLE transfer_scope ON COMMIT DROP AS
SELECT x.profile_id, x.undo, p.name,
  CASE WHEN x.undo THEN x.destination ELSE x.origin END AS old_id,
  CASE WHEN x.undo THEN x.origin ELSE x.destination END AS new_id
FROM pg_temp.move_plan x
JOIN "Profile" p ON p.id=x.profile_id AND p."deletedAt" IS NULL;

DO $$
DECLARE
  reverting boolean;
  ref record;
  bad boolean;
BEGIN
  SELECT undo INTO reverting FROM transfer_scope LIMIT 1;
  IF reverting IS NULL OR EXISTS (SELECT 1 FROM transfer_scope WHERE undo<>reverting OR old_id=new_id)
    OR (SELECT count(*) FROM transfer_scope)<>(SELECT count(*) FROM pg_temp.move_plan)
    OR (SELECT count(DISTINCT destination) FROM pg_temp.move_plan)<>(SELECT count(*) FROM transfer_scope)
    OR EXISTS (SELECT 1 FROM transfer_scope x JOIN "Profile" p ON p.id=x.profile_id
        WHERE p."organizationId"<>x.old_id OR p."isDefault"<>reverting)
    OR EXISTS (SELECT 1 FROM transfer_scope x LEFT JOIN "Organization" o ON o.id=x.old_id
        WHERE o.id IS NULL OR o."deletedAt" IS NOT NULL)
    OR EXISTS (SELECT 1 FROM "Post" WHERE "deletedAt" IS NULL AND
        (state='QUEUE' OR "publishClaim" IS NOT NULL OR "intervalInDays">0))
    OR EXISTS (SELECT 1 FROM "Flow" WHERE "deletedAt" IS NULL AND status<>'PAUSED')
    OR EXISTS (SELECT 1 FROM "ReviewLink" r JOIN "Post" p ON p.id=r."postId"
        JOIN transfer_scope x ON x.profile_id=p."profileId")
    OR EXISTS (SELECT 1 FROM "Comments" c JOIN "Post" p ON p.id=c."postId"
        JOIN transfer_scope x ON x.profile_id=p."profileId")
    OR EXISTS (SELECT 1 FROM "StudioInvite" i JOIN transfer_scope x ON x.profile_id=i."profileId")
    OR EXISTS (SELECT 1 FROM "BrandReviewPlan" b JOIN pg_temp.approval_seed a ON a.profile_id=b."profileId")
    OR EXISTS (SELECT 1 FROM "ProfileMember" m JOIN transfer_scope x ON x.profile_id=m."profileId"
        LEFT JOIN "UserOrganization" u ON u."userId"=m."userId" AND u."organizationId"=x.old_id
        LEFT JOIN "User" a ON a.id=m."userId"
        WHERE u.id IS NULL OR u.disabled OR a.id IS NULL OR NOT a.activated OR a."deletedAt" IS NOT NULL)
    OR EXISTS (SELECT 1 FROM transfer_scope x WHERE NOT EXISTS (
        SELECT FROM "ProfileMember" m WHERE m."profileId"=x.profile_id AND m.role='OWNER'))
    OR EXISTS (SELECT 1 FROM transfer_scope x JOIN "Integration" i ON x.profile_id=i."profileId"
        JOIN "Post" p ON p."integrationId"=i.id WHERE p."profileId" IS DISTINCT FROM x.profile_id)
    OR EXISTS (SELECT 1 FROM pg_temp.approval_seed a WHERE a.rule NOT IN ('OWNER','CLIENT','FLEX','MANAGER')
        OR (a.rule='OWNER')<>(a.final_id IS NOT NULL) OR a.final_id=a.reviewer_id)
    THEN RAISE EXCEPTION 'Brand split stopped at preflight'; END IF;

  -- Stop for tenant-bearing references that the forward/reverse pair does not
  -- explicitly migrate (including newly added tables). Never infer ownership.
  FOR ref IN
    SELECT c.table_name AS tab, c.column_name AS key
    FROM information_schema.columns c
    WHERE c.table_schema=current_schema()
      AND c.column_name IN ('profileId','integrationId','flowId','postId')
      AND c.table_name NOT IN ('Profile','Integration','Post','Media','Flow','Tags','PostMetricSnapshot',
        'PostQueenDailyPostMetric','PostOperation','StatusEvent','IntegrationAnalytics','SocialComments',
        'UnmatchedComment','BrandReviewPolicy')
      AND EXISTS (SELECT FROM information_schema.columns o WHERE o.table_schema=c.table_schema
        AND o.table_name=c.table_name AND o.column_name IN ('orgId','organizationId'))
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT FROM %I t JOIN %I a ON a.id=t.%I
      JOIN transfer_scope x ON x.profile_id=a.%I)', ref.tab,
      CASE ref.key WHEN 'integrationId' THEN 'Integration' WHEN 'flowId' THEN 'Flow'
        WHEN 'postId' THEN 'Post' ELSE 'Profile' END,
      ref.key, CASE WHEN ref.key='profileId' THEN 'id' ELSE 'profileId' END) INTO bad;
    IF bad THEN RAISE EXCEPTION 'Brand split stopped at unsupported reference in %',ref.tab; END IF;
  END LOOP;
  IF EXISTS (SELECT FROM "PostMetricSnapshot" m JOIN transfer_scope x ON m."profileId"=x.profile_id
      WHERE m."scopeKey" IS DISTINCT FROM format('[%s,%s]',to_json(x.old_id),to_json(x.profile_id)))
    OR EXISTS (SELECT FROM "PostMetricSnapshot" m JOIN "Integration" i ON i.id=m."integrationId"
      JOIN transfer_scope x ON x.profile_id=i."profileId" WHERE m."profileId" IS DISTINCT FROM x.profile_id)
    THEN RAISE EXCEPTION 'Brand split stopped at metric scope'; END IF;

  IF reverting THEN
    IF EXISTS (SELECT FROM transfer_scope x JOIN "Profile" p ON p."organizationId"=x.old_id WHERE p.id<>x.profile_id)
      OR EXISTS (SELECT FROM pg_temp.approval_seed a LEFT JOIN "BrandReviewPolicy" b
        ON b."profileId"=a.profile_id AND b."organizationId"=a.target AND b.revision=a.revision
        WHERE b."profileId" IS NULL)
      THEN RAISE EXCEPTION 'Workspace changed since cutover'; END IF;
    DELETE FROM "BrandReviewPolicy" b USING pg_temp.approval_seed a
      WHERE b."profileId"=a.profile_id AND b."organizationId"=a.target AND b.revision=a.revision;
  ELSE
    IF EXISTS (SELECT FROM "Organization" o JOIN transfer_scope x
      ON o.id=x.new_id OR (lower(o.name)=lower(x.name) AND o."deletedAt" IS NULL))
      THEN RAISE EXCEPTION 'Destination already exists'; END IF;
    INSERT INTO "Organization" (id, name, "apiKey", "updatedAt", "shareProviderCredentialsWithProfiles")
      SELECT new_id, name, replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''), now(), false FROM transfer_scope;
    INSERT INTO "UserOrganization" (id,"userId","organizationId",disabled,role,"updatedAt")
      SELECT gen_random_uuid()::text,u."userId",x.new_id,u.disabled,u.role,now()
      FROM transfer_scope x JOIN "ProfileMember" m ON m."profileId"=x.profile_id
      JOIN "UserOrganization" u ON u."userId"=m."userId" AND u."organizationId"=x.old_id;
  END IF;
END $$;

UPDATE "Profile" p SET "organizationId"=x.new_id, "isDefault"=NOT x.undo
  FROM transfer_scope x WHERE p.id=x.profile_id AND p."organizationId"=x.old_id;
UPDATE "Tags" t SET "orgId"=x.new_id FROM transfer_scope x
  WHERE t."profileId"=x.profile_id AND t."orgId"=x.old_id;

DO $$
DECLARE
  tab text;
  bad boolean;
BEGIN
  UPDATE "PostMetricSnapshot" m SET "organizationId"=x.new_id,
    "scopeKey"=format('[%s,%s]',to_json(x.new_id),to_json(x.profile_id))
    FROM transfer_scope x WHERE m."profileId"=x.profile_id AND m."organizationId"=x.old_id;
  IF EXISTS (SELECT FROM "PostMetricSnapshot" m JOIN transfer_scope x ON m."profileId"=x.profile_id
      WHERE m."organizationId" IS DISTINCT FROM x.new_id OR
        m."scopeKey" IS DISTINCT FROM format('[%s,%s]',to_json(x.new_id),to_json(x.profile_id)))
    THEN RAISE EXCEPTION 'Brand split failed final metric scope check'; END IF;
  FOREACH tab IN ARRAY ARRAY['Integration','Post','Media','Flow','PostQueenDailyPostMetric','PostOperation','StatusEvent']
  LOOP
    EXECUTE format('UPDATE %I t SET "organizationId"=x.new_id FROM transfer_scope x
      WHERE t."profileId"=x.profile_id AND t."organizationId"=x.old_id',tab);
    EXECUTE format('SELECT EXISTS (SELECT FROM %I t JOIN transfer_scope x ON x.profile_id=t."profileId"
      WHERE t."organizationId" IS DISTINCT FROM x.new_id)',tab) INTO bad;
    IF bad THEN RAISE EXCEPTION 'Mismatched brand in %',tab; END IF;
  END LOOP;
  FOREACH tab IN ARRAY ARRAY['IntegrationAnalytics','SocialComments','UnmatchedComment','StatusEvent']
  LOOP
    EXECUTE format('UPDATE %I t SET "organizationId"=x.new_id FROM transfer_scope x JOIN "Integration" i
      ON i."profileId"=x.profile_id WHERE t."integrationId"=i.id AND t."organizationId"=x.old_id',tab);
    EXECUTE format('SELECT EXISTS (SELECT FROM %I t JOIN "Integration" i ON i.id=t."integrationId"
      JOIN transfer_scope x ON i."profileId"=x.profile_id WHERE t."organizationId" IS DISTINCT FROM x.new_id)',tab) INTO bad;
    IF bad THEN RAISE EXCEPTION 'Mismatched channel in %',tab; END IF;
  END LOOP;
END $$;

DO $$
BEGIN
  IF (SELECT bool_and(undo) FROM transfer_scope) THEN
    UPDATE "UserOrganization" o SET disabled=true, "updatedAt"=now() FROM transfer_scope x
      WHERE o."organizationId"=x.old_id;
    UPDATE "Organization" o SET "deletedAt"=now(), "apiKey"=NULL, "updatedAt"=now()
      FROM transfer_scope x WHERE o.id=x.old_id;
  ELSE
    IF EXISTS (
      SELECT FROM pg_temp.approval_seed a
      LEFT JOIN "Profile" p ON p.id=a.profile_id AND p."organizationId"=a.target AND p."deletedAt" IS NULL
      CROSS JOIN LATERAL unnest(array_remove(ARRAY[a.reviewer_id,a.final_id,a.actor_id],NULL)) m(id)
      LEFT JOIN "ProfileMember" r ON r."profileId"=p.id AND r."userId"=m.id
      LEFT JOIN "UserOrganization" u ON u."organizationId"=a.target AND u."userId"=m.id
      LEFT JOIN "User" operator ON operator.id=m.id
      WHERE p.id IS NULL OR r.id IS NULL OR r.role NOT IN ('OWNER','MANAGER') OR (m.id=a.actor_id AND r.role<>'OWNER')
        OR u.id IS NULL OR u.disabled OR u.role NOT IN ('ADMIN','SUPERADMIN')
        OR NOT operator.activated OR operator."deletedAt" IS NOT NULL
    ) THEN RAISE EXCEPTION 'Ineligible approval assignment'; END IF;
    INSERT INTO "BrandReviewPolicy" ("profileId","organizationId",rule,"reviewerId","finalId",revision,"updatedBy","updatedAt")
      SELECT profile_id,target,rule::"BrandReviewRule",reviewer_id,final_id,revision,actor_id,now() FROM pg_temp.approval_seed;
  END IF;
  IF EXISTS (SELECT FROM transfer_scope x JOIN "Tags" t ON t."profileId"=x.profile_id WHERE t."orgId"<>x.new_id)
    OR EXISTS (SELECT FROM "Post" p JOIN "Integration" i ON i.id=p."integrationId"
      WHERE p."organizationId"<>i."organizationId" OR p."profileId" IS DISTINCT FROM i."profileId")
    OR EXISTS (SELECT FROM "Flow" f JOIN "Integration" i ON i.id=f."integrationId"
      WHERE f."organizationId"<>i."organizationId" OR f."profileId" IS DISTINCT FROM i."profileId")
    OR EXISTS (SELECT FROM "Post" p JOIN "TagsPosts" r ON r."postId"=p.id JOIN "Tags" t ON r."tagId"=t.id
      WHERE p."organizationId"<>t."orgId" OR p."profileId" IS DISTINCT FROM t."profileId")
    OR EXISTS (SELECT FROM "Post" p CROSS JOIN LATERAL jsonb_array_elements(p.image::jsonb) a
        JOIN "Media" m ON m.id=a->>'id' WHERE p."organizationId"<>m."organizationId" OR p."profileId" IS DISTINCT FROM m."profileId")
    OR EXISTS (SELECT FROM transfer_scope x JOIN "ProfileMember" m ON m."profileId"=x.profile_id
      LEFT JOIN "UserOrganization" u ON u."organizationId"=x.new_id AND m."userId"=u."userId" AND NOT u.disabled
      WHERE u.id IS NULL)
    OR EXISTS (SELECT FROM transfer_scope x WHERE
        (SELECT count(*) FROM "Profile" f WHERE f."organizationId"=x.new_id AND f."isDefault" AND f."deletedAt" IS NULL)<>1)
    THEN RAISE EXCEPTION 'Brand split failed final consistency checks'; END IF;
END $$;
