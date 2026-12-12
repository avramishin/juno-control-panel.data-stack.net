import { paginateGetParametersByPath, SSMClient } from "@aws-sdk/client-ssm";
import { posix } from "node:path";

const KEY_NAME = "DATA_ENCRYPTION_KEY";

/** Overrides the local encryption key with its decrypted Parameter Store value. */
export async function loadEncryptionKeyParam(): Promise<void> {
  const path = parameterStorePath(process.env);
  if (!path) {
    return;
  }
  const client = new SSMClient({ region: process.env.AWS_REGION?.trim() || "us-east-1" });

  try {
    for await (const page of paginateGetParametersByPath(
      { client }, { Path: path, WithDecryption: true },
    )) {
      for (const parameter of page.Parameters ?? []) {
        if (parameter.Name && posix.basename(parameter.Name).toUpperCase() === KEY_NAME &&
          parameter.Value !== undefined) {
          process.env[KEY_NAME] = parameter.Value;
          return;
        }
      }
    }
  } catch (error) {
    const reason = error instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,80}$/.test(error.name)
      ? ` (${error.name})`
      : "";
    throw new Error(`Unable to read DATA_ENCRYPTION_KEY from SSM Parameter Store${reason}`);
  } finally {
    client.destroy();
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("DATA_ENCRYPTION_KEY was not found under the configured SSM parameter path");
  }
}

/** Resolves the explicit SSM path or the shared service and environment convention. */
function parameterStorePath(env: NodeJS.ProcessEnv): string | undefined {
  const service = env.SERVICE_NAME?.trim();
  const stage = env.SERVICE_ENV?.trim();
  const value = env.SSM_PARAMETER_PATH?.trim() ||
    (service && stage ? `/${service}/${stage.charAt(0).toUpperCase()}${stage.slice(1)}` : undefined);
  if (!value) {
    return undefined;
  }
  const path = `/${value.replace(/^\/+|\/+$/g, "")}`;
  if (path === "/") {
    throw new Error("SSM_PARAMETER_PATH must identify a parameter hierarchy");
  }
  return path;
}
