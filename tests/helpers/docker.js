import os from "node:os";
import path from "node:path";

// Keep the user's Docker context when isolating Git and Secretlint settings.
export function dockerTestEnv(home, env = process.env) {
  const config = env.DOCKER_CONFIG || path.join(env.HOME || os.homedir(), ".docker");
  return {
    ...env,
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    DOCKER_CONFIG: path.resolve(config),
  };
}
