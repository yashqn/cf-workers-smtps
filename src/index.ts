export { createSmtpsClient, sendSmtpsEmail } from "./client.js";
export { SmtpsError } from "./errors.js";
export {
  buildMimeMessage,
  dotStuff,
  encodeBase64Utf8,
  formatEmailAddress,
  parseEmailAddress,
  sanitizeHeaderValue,
  wrapBase64Lines,
  type BuiltMimeMessage,
} from "./mime.js";
export type {
  EmailAddress,
  EmailAddressInput,
  EmailMessage,
  SendEmailResult,
  SendSmtpsEmailOptions,
  SmtpsAuthConfig,
  SmtpsAuthMethod,
  SmtpsClient,
  SmtpsClientConfig,
  SmtpsErrorStage,
  SmtpsSocket,
  SocketConnector,
} from "./types.js";
