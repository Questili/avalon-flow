import { AvalonChatError, STORED_ID } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { ServerConfig } from "../../config.ts";

/** A connection's key and the header it travels in. Redacted from the moment it is read. */
export type ConnectionKey = { readonly header: string; readonly key: string };

const Stored = Schema.fromJsonString(Schema.Struct({ header: Schema.String, key: Schema.String }));
const decode = Schema.decodeUnknownOption(Stored);
const encode = Schema.encodeSync(Stored);

const SignInFields = Schema.Struct({
  accessToken: Schema.String,
  refreshToken: Schema.optional(Schema.String),
  expiresAt: Schema.optional(Schema.Number),
  scope: Schema.optional(Schema.String),
  issuer: Schema.String,
  tokenEndpoint: Schema.String,
  basicOnly: Schema.Boolean,
  clientId: Schema.String,
  clientSecret: Schema.optional(Schema.String),
  resource: Schema.optional(Schema.String),
  /** A server address that is itself a password (Zoho), kept here rather than in SQLite. */
  secretUrl: Schema.optional(Schema.String),
});
/** A connection's sign-in: its tokens, and the client and server they belong to. */
export type SignInSecret = typeof SignInFields.Type;
const StoredSignIn = Schema.fromJsonString(Schema.Struct({ signIn: SignInFields }));
const decodeSignIn = Schema.decodeUnknownOption(StoredSignIn);
const encodeSignIn = Schema.encodeSync(StoredSignIn);

/** A sign-in client the owner made at a service and pasted once; Microsoft's needs no secret. */
export type SignInClient = {
  readonly clientId: string;
  readonly clientSecret?: string | undefined;
};
const StoredClient = Schema.fromJsonString(
  Schema.Struct({ clientId: Schema.String, clientSecret: Schema.optional(Schema.String) }),
);
const decodeClient = Schema.decodeUnknownOption(StoredClient);
const encodeClient = Schema.encodeSync(StoredClient);
const clientName = (service: string) => `${STORED_ID.oauthClientDash}${service}`;

// The store's own errors name only the secret, never its value; callers see none of them.
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow couldn't reach its secret store.",
});

const secretName = (connectionId: string) => `${STORED_ID.connectionDash}${connectionId}`;
const socialName = (groupId: string) => `${STORED_ID.socialDash}${groupId}`;
const picturesName = (vendor: string) => `${STORED_ID.picturesDash}${vendor}`;
// The store keeps each secret as `<name>.bin`; connection ids are `conn_` and 24 hex digits.
const storedName = new RegExp(String.raw`^${STORED_ID.connectionDash}(conn_[0-9a-f]{24})\.bin$`);

/**
 * Connection credentials, kept only in the server's secret store (a 0600 file in its 0700
 * secrets directory), never in SQLite, logs, spans, errors, tool output or call rows.
 */
export class AvalonConnectionSecrets extends Context.Service<
  AvalonConnectionSecrets,
  {
    readonly get: (
      connectionId: string,
    ) => Effect.Effect<Option.Option<Redacted.Redacted<ConnectionKey>>, AvalonChatError>;
    readonly set: (
      connectionId: string,
      key: Redacted.Redacted<ConnectionKey>,
    ) => Effect.Effect<void, AvalonChatError>;
    readonly remove: (connectionId: string) => Effect.Effect<void, AvalonChatError>;
    readonly getSignIn: (
      connectionId: string,
    ) => Effect.Effect<Option.Option<Redacted.Redacted<SignInSecret>>, AvalonChatError>;
    readonly setSignIn: (
      connectionId: string,
      secret: Redacted.Redacted<SignInSecret>,
    ) => Effect.Effect<void, AvalonChatError>;
    readonly getClient: (
      service: string,
    ) => Effect.Effect<Option.Option<Redacted.Redacted<SignInClient>>, AvalonChatError>;
    /** `None` forgets the client. */
    readonly setClient: (
      service: string,
      client: Option.Option<Redacted.Redacted<SignInClient>>,
    ) => Effect.Effect<void, AvalonChatError>;
    /** A social group's key for its posting service, by group id. */
    readonly getSocialKey: (
      groupId: string,
    ) => Effect.Effect<Option.Option<Redacted.Redacted<string>>, AvalonChatError>;
    readonly setSocialKey: (
      groupId: string,
      key: Redacted.Redacted<string>,
    ) => Effect.Effect<void, AvalonChatError>;
    readonly removeSocialKey: (groupId: string) => Effect.Effect<void, AvalonChatError>;
    /** The company's key for a picture service, by vendor name. */
    readonly getPicturesKey: (
      vendor: string,
    ) => Effect.Effect<Option.Option<Redacted.Redacted<string>>, AvalonChatError>;
    readonly setPicturesKey: (
      vendor: string,
      key: Redacted.Redacted<string>,
    ) => Effect.Effect<void, AvalonChatError>;
    readonly removePicturesKey: (vendor: string) => Effect.Effect<void, AvalonChatError>;
    /** The connection ids that have a credential stored, for the sweep at start. */
    readonly stored: () => Effect.Effect<ReadonlyArray<string>, AvalonChatError>;
  }
>()("t3/avalon/connections/ConnectionSecrets/AvalonConnectionSecrets") {}

const make = Effect.gen(function* () {
  const store = yield* ServerSecretStore.ServerSecretStore;
  const fs = yield* FileSystem.FileSystem;
  const config = yield* ServerConfig;
  const read = (name: string) =>
    store.get(name).pipe(
      Effect.mapError(() => unavailable),
      Effect.map(Option.map((bytes) => new TextDecoder().decode(bytes))),
    );
  const write = (name: string, text: string) =>
    store.set(name, new TextEncoder().encode(text)).pipe(Effect.mapError(() => unavailable));
  return AvalonConnectionSecrets.of({
    getSignIn: Effect.fn("AvalonConnectionSecrets.getSignIn")(function* (connectionId) {
      const text = yield* read(secretName(connectionId));
      return Option.flatMap(text, (value) =>
        decodeSignIn(value).pipe(Option.map((stored) => Redacted.make(stored.signIn))),
      );
    }),
    setSignIn: Effect.fn("AvalonConnectionSecrets.setSignIn")(function* (connectionId, secret) {
      yield* write(secretName(connectionId), encodeSignIn({ signIn: Redacted.value(secret) }));
    }),
    getClient: Effect.fn("AvalonConnectionSecrets.getClient")(function* (service) {
      const text = yield* read(clientName(service));
      return Option.flatMap(text, (value) => decodeClient(value).pipe(Option.map(Redacted.make)));
    }),
    setClient: Effect.fn("AvalonConnectionSecrets.setClient")(function* (service, client) {
      if (Option.isNone(client))
        return yield* store.remove(clientName(service)).pipe(Effect.mapError(() => unavailable));
      yield* write(clientName(service), encodeClient(Redacted.value(client.value)));
    }),
    get: Effect.fn("AvalonConnectionSecrets.get")(function* (connectionId) {
      const bytes = yield* store
        .get(secretName(connectionId))
        .pipe(Effect.mapError(() => unavailable));
      return Option.flatMap(bytes, (value) =>
        decode(new TextDecoder().decode(value)).pipe(Option.map((key) => Redacted.make(key))),
      );
    }),
    set: Effect.fn("AvalonConnectionSecrets.set")(function* (connectionId, key) {
      yield* store
        .set(secretName(connectionId), new TextEncoder().encode(encode(Redacted.value(key))))
        .pipe(Effect.mapError(() => unavailable));
    }),
    remove: Effect.fn("AvalonConnectionSecrets.remove")(function* (connectionId) {
      yield* store.remove(secretName(connectionId)).pipe(Effect.mapError(() => unavailable));
    }),
    getSocialKey: Effect.fn("AvalonConnectionSecrets.getSocialKey")(function* (groupId) {
      return Option.map(yield* read(socialName(groupId)), Redacted.make);
    }),
    setSocialKey: Effect.fn("AvalonConnectionSecrets.setSocialKey")(function* (groupId, key) {
      yield* write(socialName(groupId), Redacted.value(key));
    }),
    removeSocialKey: Effect.fn("AvalonConnectionSecrets.removeSocialKey")(function* (groupId) {
      yield* store.remove(socialName(groupId)).pipe(Effect.mapError(() => unavailable));
    }),
    getPicturesKey: Effect.fn("AvalonConnectionSecrets.getPicturesKey")(function* (vendor) {
      return Option.map(yield* read(picturesName(vendor)), Redacted.make);
    }),
    setPicturesKey: Effect.fn("AvalonConnectionSecrets.setPicturesKey")(function* (vendor, key) {
      yield* write(picturesName(vendor), Redacted.value(key));
    }),
    removePicturesKey: Effect.fn("AvalonConnectionSecrets.removePicturesKey")(function* (vendor) {
      yield* store.remove(picturesName(vendor)).pipe(Effect.mapError(() => unavailable));
    }),
    stored: Effect.fn("AvalonConnectionSecrets.stored")(function* () {
      const names = yield* fs
        .readDirectory(config.secretsDir)
        .pipe(Effect.mapError(() => unavailable));
      return names.flatMap((name) => {
        const match = storedName.exec(name);
        return match === null ? [] : [match[1]!];
      });
    }),
  });
});

/** Brings its own secret store: the same files as the server's. */
export const layer = Layer.effect(AvalonConnectionSecrets, make).pipe(
  Layer.provide(ServerSecretStore.layer),
);
