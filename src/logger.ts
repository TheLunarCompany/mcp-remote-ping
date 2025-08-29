import pino from "pino";

export const logger = pino({
  transport: {
    target: "pino-pretty",
    options: {
      colorize: true,
      translateTime: "HH:MM:ss.l",
      ignore: "pid,hostname",
      messageFormat: "{if component}[{component}] {end}{msg}",
      singleLine: true,
    },
  },
  level: process.env["LOG_LEVEL"] || "info",
});

export const createChildLogger = (
  name: string,
  bindings?: Record<string, any>
) => {
  return logger.child({ component: name, ...bindings });
};
