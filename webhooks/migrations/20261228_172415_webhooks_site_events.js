export async function up({ db, sql }) {
  await db.execute(sql`
   ALTER TYPE "public"."enum_webhook_endpoints_events" ADD VALUE 'event.created' BEFORE 'form.submitted';
  ALTER TYPE "public"."enum_webhook_endpoints_events" ADD VALUE 'event.updated' BEFORE 'form.submitted';
  ALTER TYPE "public"."enum_webhook_endpoints_events" ADD VALUE 'event.published' BEFORE 'form.submitted';
  ALTER TYPE "public"."enum_webhook_endpoints_events" ADD VALUE 'event.unpublished' BEFORE 'form.submitted';
  ALTER TYPE "public"."enum_webhook_endpoints_events" ADD VALUE 'event.deleted' BEFORE 'form.submitted';`)
}

export async function down({ db, sql }) {
  await db.execute(sql`
   ALTER TABLE "webhook_endpoints_events" ALTER COLUMN "value" SET DATA TYPE text;
  DROP TYPE "public"."enum_webhook_endpoints_events";
  CREATE TYPE "public"."enum_webhook_endpoints_events" AS ENUM('page.created', 'page.updated', 'page.published', 'page.unpublished', 'page.deleted', 'post.created', 'post.updated', 'post.published', 'post.unpublished', 'post.deleted', 'form.submitted', 'media.uploaded');
  ALTER TABLE "webhook_endpoints_events" ALTER COLUMN "value" SET DATA TYPE "public"."enum_webhook_endpoints_events" USING "value"::"public"."enum_webhook_endpoints_events";`)
}
