CREATE TABLE "update_check" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"checked_on" date NOT NULL,
	"latest_version" text,
	CONSTRAINT "update_check_one_row" CHECK ("update_check"."id" = 1)
);
