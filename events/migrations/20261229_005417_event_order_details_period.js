export async function up({ db, sql }) {
  await db.execute(sql`
   ALTER TABLE "event_settings" ADD COLUMN "order_retention_days" numeric;`)
}

export async function down({ db, sql }) {
  await db.execute(sql`
   ALTER TABLE "event_settings" DROP COLUMN "order_retention_days";`)
}
