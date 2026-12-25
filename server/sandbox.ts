import { Daytona } from "@daytona/sdk";
import { Sentry } from "./sentry";

type Sandbox = Awaited<ReturnType<Daytona["v2"]["create"]>>;

// /tmp exists in every image; the v2 default sandbox has no /home/daytona.
export const WORKDIR = "/tmp/roast/target";

/** One Daytona v2 sandbox per roast: clone, run checks, apply the fix, push. */
export class RoastSandbox {
  private constructor(
    private daytona: Daytona,
    readonly sandbox: Sandbox,
  ) {}

  static async create(roastId: string) {
    const daytona = new Daytona({ apiKey: process.env.DAYTONA_API_KEY, requestTimeoutSeconds: 120 });
    const sandbox = await Sentry.startSpan({ op: "daytona.create", name: "daytona v2 create sandbox" }, () =>
      daytona.v2.create({
        name: `roast-${roastId}`.slice(0, 60),
        labels: { app: "roast-and-fix" },
        waitSeconds: 120,
      }),
    );
    if (sandbox.state !== "started") await sandbox.wait();
    return new RoastSandbox(daytona, sandbox);
  }

  /** Runs a shell command and never throws on a non-zero exit. */
  // /tmp/node/bin is where proof.ts puts Node when the image has none.
  async sh(cmd: string, opts: { cwd?: string; env?: Record<string, string>; timeout?: number; max?: number } = {}) {
    return Sentry.startSpan({ op: "daytona.exec", name: cmd.split("\n")[0].slice(0, 80) }, async (span) => {
      const res = await this.sandbox.exec(`export PATH="/tmp/node/bin:$PATH"\n${cmd}`, {
        cwd: opts.cwd ?? WORKDIR,
        env: opts.env,
        executionTimeoutSeconds: opts.timeout ?? 120,
        timeoutSeconds: (opts.timeout ?? 120) + 15,
      });
      span.setAttribute("process.exit_code", res.exitCode ?? -1);
      return { code: res.exitCode ?? -1, out: (res.output ?? "").slice(-(opts.max ?? 6000)) };
    });
  }

  async read(path: string) {
    return this.sandbox.fs.readText(path.startsWith("/") ? path : `${WORKDIR}/${path}`);
  }

  async write(path: string, text: string) {
    await this.sandbox.fs.writeText(path.startsWith("/") ? path : `${WORKDIR}/${path}`, text);
  }

  async dispose() {
    try {
      await this.daytona.v2.delete(this.sandbox);
    } catch (e) {
      Sentry.captureException(e);
    }
  }
}
