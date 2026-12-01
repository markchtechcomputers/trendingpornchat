CREATE TABLE `channel_posts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`content` text NOT NULL,
	`authorId` int NOT NULL,
	`isHidden` boolean NOT NULL DEFAULT false,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `channel_posts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `channel_settings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`channelKey` varchar(64) NOT NULL,
	`description` text NOT NULL,
	`bio` text NOT NULL,
	`avatarUrl` varchar(1024) NOT NULL,
	`updatedBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `channel_settings_id` PRIMARY KEY(`id`),
	CONSTRAINT `channel_settings_channelKey_unique` UNIQUE(`channelKey`)
);
--> statement-breakpoint
CREATE TABLE `post_reactions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`postId` int NOT NULL,
	`userId` int NOT NULL,
	`emoji` varchar(16) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `post_reactions_id` PRIMARY KEY(`id`),
	CONSTRAINT `post_reactions_post_member_unique` UNIQUE(`postId`,`userId`)
);
--> statement-breakpoint
CREATE TABLE `post_reports` (
	`id` int AUTO_INCREMENT NOT NULL,
	`postId` int NOT NULL,
	`reporterId` int NOT NULL,
	`reason` enum('underage','nonconsensual','illegal','other') NOT NULL,
	`details` text,
	`status` enum('open','resolved') NOT NULL DEFAULT 'open',
	`resolvedBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`resolvedAt` timestamp,
	CONSTRAINT `post_reports_id` PRIMARY KEY(`id`)
);
