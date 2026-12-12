export type ParsedNodeErrorStack =
  | []
  | {
      error: string;
      stack: Array<[method: string, location: string]>;
    };

/** Converts a Node.js stack string into compact method and source-location frames. */
export function parseNodeErrorStack(stack: string): ParsedNodeErrorStack {
  if (!stack) {
    return [];
  }

  const stack_lines = stack.split("\n");
  const error_message = stack_lines[0];
  const stack_frames = stack_lines
    .slice(1)
    .map(
      /** Extracts the method and source location from one stack frame. */
      (line): [string, string] | null => {
        const match = line.match(/at (?:(.+)\s+\()?(.+):(\d+):(\d+)\)?/);
        if (!match) {
          return null;
        }

        let file = match[2];
        const source_match = file.match(/.+\/src\/(.+)/);
        if (source_match) {
          file = source_match[1];
        }

        const method = match[1] ? match[1].trim() : "(anonymous)";
        if (method === "processTicksAndRejections") {
          return null;
        }

        return [
          method,
          `${file} ${Number.parseInt(match[3], 10)}:${Number.parseInt(match[4], 10)}`,
        ];
      },
    )
    .filter(
      /** Drops lines that could not be parsed as stack frames. */
      (frame): frame is [string, string] => frame !== null,
    );

  return { error: error_message, stack: stack_frames };
}
