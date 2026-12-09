/**
 * The icons a car can wear, and the car bodies it can be drawn as.
 *
 * A car's look is picked in this order, first match wins:
 *   icon:  the train's `icon:` on that car, the car's own `icon:`, the adapter's
 *          icon (aws.s3-object wears the S3 icon, aws.dynamodb-item DynamoDB),
 *          then the system's category glyph (systems.ts).
 *   shape: the train's `shape:`, the car's own `shape:`, then the category's body.
 *
 * Every icon is optional: none is forced on a car. The AWS office set (office building,
 * users, client, mobile, documents, folder, WorkMail, WorkDocs, WorkSpaces, Chime,
 * Connect, QuickSight) is never picked by an adapter; a car wears one only by asking.
 *
 * So icons and bodies mix and match: an S3 icon on a boxcar, a Lambda on a
 * flatcar. The colour never changes with them: it follows the system.
 */

/** Every icon by id. `glyph` is the drawing name in graphics.ts. */
export const ICONS: Record<string, { name: string; group: "general" | "aws" | "aws-office" | "trigger"; glyph: string }> = {
  browser: { name: "Browser window", group: "general", glyph: "browser window" },
  bucket: { name: "Bucket", group: "general", glyph: "bucket" },
  cloud: { name: "Cloud", group: "general", glyph: "cloud" },
  envelope: { name: "Envelope", group: "general", glyph: "envelope" },
  chat: { name: "Speech bubble", group: "general", glyph: "speech bubble" },
  ticket: { name: "Ticket", group: "general", glyph: "ticket" },
  page: { name: "Page", group: "general", glyph: "page" },
  card: { name: "Card", group: "general", glyph: "card" },
  key: { name: "Key", group: "general", glyph: "key" },
  pulse: { name: "Pulse", group: "general", glyph: "pulse" },
  crate: { name: "Crate", group: "general", glyph: "crate" },
  clock: { name: "Clock", group: "trigger", glyph: "schedule" },
  branch: { name: "Branch", group: "trigger", glyph: "ci" },
  terminal: { name: "Terminal", group: "trigger", glyph: "cli" },
  agent: { name: "Agent", group: "trigger", glyph: "mcp" },
  "aws-s3": { name: "Amazon S3", group: "aws", glyph: "aws-s3" },
  "aws-dynamodb": { name: "Amazon DynamoDB", group: "aws", glyph: "aws-dynamodb" },
  "aws-rds": { name: "Amazon RDS", group: "aws", glyph: "aws-rds" },
  "aws-lambda": { name: "AWS Lambda", group: "aws", glyph: "aws-lambda" },
  "aws-sqs": { name: "Amazon SQS", group: "aws", glyph: "aws-sqs" },
  "aws-sns": { name: "Amazon SNS", group: "aws", glyph: "aws-sns" },
  "aws-eventbridge": { name: "Amazon EventBridge", group: "aws", glyph: "aws-eventbridge" },
  "aws-step-functions": { name: "AWS Step Functions", group: "aws", glyph: "aws-step-functions" },
  "aws-api-gateway": { name: "Amazon API Gateway", group: "aws", glyph: "aws-api-gateway" },
  "aws-cloudwatch": { name: "Amazon CloudWatch", group: "aws", glyph: "aws-cloudwatch" },
  "aws-cognito": { name: "Amazon Cognito", group: "aws", glyph: "aws-cognito" },
  "aws-ses": { name: "Amazon SES", group: "aws", glyph: "aws-ses" },
  "aws-kinesis": { name: "Amazon Kinesis", group: "aws", glyph: "aws-kinesis" },
  "aws-secrets-manager": { name: "AWS Secrets Manager", group: "aws", glyph: "aws-secrets-manager" },
  "aws-office-building": { name: "Office building", group: "aws-office", glyph: "aws-office-building" },
  "aws-users": { name: "Users", group: "aws-office", glyph: "aws-users" },
  "aws-client": { name: "Client (desktop)", group: "aws-office", glyph: "aws-client" },
  "aws-mobile": { name: "Mobile client", group: "aws-office", glyph: "aws-mobile" },
  "aws-documents": { name: "Documents", group: "aws-office", glyph: "aws-documents" },
  "aws-folder": { name: "Folder", group: "aws-office", glyph: "aws-folder" },
  "aws-workmail": { name: "Amazon WorkMail", group: "aws-office", glyph: "aws-workmail" },
  "aws-workdocs": { name: "Amazon WorkDocs", group: "aws-office", glyph: "aws-workdocs" },
  "aws-workspaces": { name: "Amazon WorkSpaces", group: "aws-office", glyph: "aws-workspaces" },
  "aws-chime": { name: "Amazon Chime", group: "aws-office", glyph: "aws-chime" },
  "aws-connect": { name: "Amazon Connect", group: "aws-office", glyph: "aws-connect" },
  "aws-quicksight": { name: "Amazon QuickSight", group: "aws-office", glyph: "aws-quicksight" },
};
export const ICON_IDS = Object.keys(ICONS) as [string, ...string[]];

export const CAR_SHAPES = ["boxcar", "mailcar", "coach", "tankcar", "hopper", "gondola", "reefer", "armoured", "wellcar", "flatcar"] as const;
export type CarShapeId = (typeof CAR_SHAPES)[number];

/** Built-in adapters that imply an icon. */
export const ADAPTER_ICONS: Record<string, string> = {
  "aws.s3-object": "aws-s3",
  "aws.dynamodb-item": "aws-dynamodb",
};

/** The icon and shape a car is drawn with (undefined = the category's own). */
export function carLook(car?: { adapter?: string; icon?: string; shape?: string }, use?: { icon?: string; shape?: string }): { icon?: string; shape?: string } {
  return {
    icon: use?.icon ?? car?.icon ?? (car?.adapter ? ADAPTER_ICONS[car.adapter] : undefined),
    shape: use?.shape ?? car?.shape,
  };
}
