CREATE TABLE `expenses` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`category` text DEFAULT 'other' NOT NULL,
	`frequency` text DEFAULT 'monthly' NOT NULL,
	`amount` integer DEFAULT 0 NOT NULL,
	`month_key` text NOT NULL,
	`note` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `finance_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`target_monthly_profit` integer DEFAULT 0 NOT NULL,
	`operating_days_per_month` integer DEFAULT 26 NOT NULL,
	`hidden_cost_rate_bps` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL
);
