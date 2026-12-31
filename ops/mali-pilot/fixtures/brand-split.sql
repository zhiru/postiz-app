-- Synthetic fixture for the disposable local Unix-socket test only.
INSERT INTO "Organization"(id,name,"updatedAt") VALUES ('internal','Team',now());
INSERT INTO "User"(id,email,"providerName",timezone,"updatedAt") SELECT x,x||'@test.invalid','LOCAL',0,now() FROM unnest(ARRAY['owner','reviewer','member']) x;
INSERT INTO "UserOrganization"(id,"userId","organizationId",role,"updatedAt") SELECT id,id,'internal','ADMIN',now() FROM "User";
INSERT INTO "Profile"(id,name,slug,"organizationId","isDefault","updatedAt")
 SELECT x,x,x,'internal',x='main',now() FROM unnest(ARRAY['main','individual','agency','one','two']) x;
INSERT INTO "ProfileMember"(id,"userId","profileId",role,"updatedAt")
 SELECT p.id||u.id,u.id,p.id,(CASE u.id WHEN 'owner' THEN 'OWNER' ELSE 'MANAGER' END)::"ProfileRole",now()
 FROM "Profile" p CROSS JOIN "User" u WHERE u.id!='member' OR p.id='main';
INSERT INTO "Integration"(id,"internalId","organizationId",name,"providerIdentifier",type,token,"profileId",profile)
 SELECT 'ig-'||id,id,'internal',name,'instagram','social','fake',id,'brand.'||id FROM "Profile";
INSERT INTO "Post"(id,"publishDate","organizationId","integrationId",content,"group","updatedAt","profileId",image,state,settings)
 SELECT 'p-'||id,now()+interval '3 days','internal','ig-'||id,'Demo '||name,id,now(),id,
 json_build_array(json_build_object('id','m-'||id,'path','https://fixture.invalid/uploads/2026/12/01/'||id||'.png'))::text,
 'DRAFT','{"post_type":"post"}' FROM "Profile";
INSERT INTO "Media"(id,"organizationId",name,path,"profileId","updatedAt",status)
 SELECT 'm-'||id,'internal',name,'https://fixture.invalid/uploads/2026/12/01/'||id||'.png',id,now(),'ready' FROM "Profile";
INSERT INTO "PostMetricSnapshot"(id,"organizationId","integrationId","profileId","postId","remoteId","scopeKey","capturedHour",source,status,metrics)
 SELECT id,'internal','ig-'||id,id,'p-'||id,id,format('[%s,%s]',to_json('internal'::text),to_json(id)),now(),'demo','ok','{}' FROM "Profile";
INSERT INTO "ProfilePersona"(id,"profileId","updatedAt") VALUES ('persona','one',now());
INSERT INTO "Flow"(id,"organizationId","profileId","integrationId",name,"updatedAt",status)
 VALUES ('f','internal','one','ig-one','Paused test',now(),'PAUSED');
INSERT INTO "Tags"(id,name,color,"orgId","profileId","updatedAt") VALUES ('tag','demo','red','internal','two',now());
INSERT INTO "TagsPosts"("postId","tagId","updatedAt") VALUES ('p-two','tag',now());
INSERT INTO "SocialComments"(id,"organizationId","integrationId","providerCommentId","postId",content,"publishedAt","updatedAt")
 VALUES ('comment','internal','ig-one','social-id','p-one','Test only',now(),now());
INSERT INTO "IntegrationAnalytics"(id,"organizationId","integrationId",date,metric,value,"updatedAt")
 VALUES ('analysis','internal','ig-two',now(),'views',42,now());
INSERT INTO "UnmatchedComment"(id,"integrationId","organizationId","igMediaId","igCommentId","igCommenterId","commentText","updatedAt")
 VALUES ('unmatched','ig-two','internal','12','34','56','Test only',now());
INSERT INTO "PostOperation"(id,"organizationId","profileId","requestHash") VALUES ('operation','internal','one','demo');
INSERT INTO "StatusEvent"(id,"organizationId","profileId","integrationId",type,severity)
 VALUES ('alert','internal','one','ig-one','AUTOMATION_FAILED','CRITICAL');
CREATE TEMP TABLE move_plan (
  profile_id text PRIMARY KEY, origin text NOT NULL, destination text NOT NULL UNIQUE, undo boolean NOT NULL
) ON COMMIT DROP;
CREATE TEMP TABLE approval_seed (
  profile_id text PRIMARY KEY, target text NOT NULL, rule text NOT NULL, reviewer_id text NOT NULL,
  final_id text, actor_id text NOT NULL, revision text NOT NULL
) ON COMMIT DROP;
INSERT INTO move_plan VALUES ('one','internal','client1',false),('two','internal','client2',false);
INSERT INTO approval_seed VALUES
 ('one','client1','CLIENT','reviewer',NULL,'owner',gen_random_uuid()::text),
 ('two','client2','FLEX','reviewer',NULL,'owner',gen_random_uuid()::text),
 ('main','internal','MANAGER','reviewer',NULL,'owner',gen_random_uuid()::text),
 ('individual','internal','OWNER','reviewer','owner','owner',gen_random_uuid()::text);
