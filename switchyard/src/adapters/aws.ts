import type { Adapter } from "./types.js";
import { NotArrived, optionalImport, str } from "./types.js";

/**
 * AWS receipt checks. Credentials come from the default provider chain (env,
 * profile, SSO, instance or task role): the yard never holds AWS keys.
 * A missing object or item is NotArrived, so a coupling's wait polls for it.
 */

const HINT = "Install the AWS SDK v3 client in the project that runs the yard, or set SWITCHYARD_NODE_PATH.";

async function client<T>(ctx: { shared: Map<string, unknown> }, key: string, make: () => Promise<T>): Promise<T> {
  let c = ctx.shared.get(key) as T | undefined;
  if (!c) {
    c = await make();
    ctx.shared.set(key, c);
  }
  return c;
}

export const s3ObjectAdapter: Adapter = {
  name: "aws.s3-object",
  description: "Confirms an S3 object exists (HeadObject); outputs its size, etag, metadata.",
  config: { required: ["bucket", "key"], optional: ["region", "min_size"] },
  defaultSteps: [
    { id: "head_object", name: "HeadObject", kind: "check", emits: [], optional: false },
    { id: "verify", name: "Verify size and metadata", kind: "check", emits: [], optional: false },
  ],
  async run(ctx, config) {
    const bucket = str(config, "bucket");
    const key = str(config, "key");
    const region = config.region ? String(config.region) : undefined;
    const sdk = await optionalImport<any>("@aws-sdk/client-s3", HINT);
    const s3 = await client(ctx, `s3:${region ?? "default"}`, async () => new sdk.S3Client({ region }));
    const head = await ctx.step(
      "head_object",
      async () => {
        try {
          return await s3.send(new sdk.HeadObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: ctx.signal });
        } catch (e: any) {
          if (e?.name === "NotFound" || e?.$metadata?.httpStatusCode === 404) {
            throw new NotArrived(`s3://${bucket}/${key} not found`);
          }
          throw e;
        }
      },
      `s3://${bucket}/${key}`,
    );
    await ctx.step("verify", () => {
      const min = Number(config.min_size ?? 0);
      if ((head.ContentLength ?? 0) < min) throw new NotArrived(`object is ${head.ContentLength} bytes, want >= ${min}`);
    });
    return {
      bucket,
      key,
      size: head.ContentLength ?? 0,
      etag: head.ETag ?? "",
      last_modified: head.LastModified ? new Date(head.LastModified).toISOString() : "",
      version_id: head.VersionId ?? "",
      metadata: head.Metadata ?? {},
    };
  },
};

export const dynamoItemAdapter: Adapter = {
  name: "aws.dynamodb-item",
  description: "Reads one DynamoDB item by key (strongly consistent by default); outputs the item.",
  config: { required: ["table", "key"], optional: ["region", "consistent_read"] },
  defaultSteps: [{ id: "get_item", name: "GetItem", kind: "check", emits: [], optional: false }],
  async run(ctx, config) {
    const table = str(config, "table");
    const key = config.key as Record<string, unknown>;
    if (!key || typeof key !== "object") throw new Error("config.key must be an object of key attributes");
    const region = config.region ? String(config.region) : undefined;
    const base = await optionalImport<any>("@aws-sdk/client-dynamodb", HINT);
    const lib = await optionalImport<any>("@aws-sdk/lib-dynamodb", HINT);
    const doc = await client(ctx, `ddb:${region ?? "default"}`, async () =>
      lib.DynamoDBDocumentClient.from(new base.DynamoDBClient({ region })),
    );
    const res = await ctx.step(
      "get_item",
      () =>
        doc.send(new lib.GetCommand({ TableName: table, Key: key, ConsistentRead: config.consistent_read !== false }), {
          abortSignal: ctx.signal,
        }),
      table,
    );
    if (!res.Item) throw new NotArrived(`no item in ${table} for ${JSON.stringify(key)}`);
    return { item: res.Item };
  },
};
