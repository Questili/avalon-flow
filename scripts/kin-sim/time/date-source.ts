export function dateSource(native: string, now: string) {
  return `new Proxy(${native}, {
    construct: (target, args, newTarget) =>
      Reflect.construct(target, args.length === 0 ? [${now}()] : args, newTarget),
    apply: () => new ${native}(${now}()).toString(),
    get: (target, key, receiver) => key === "now" ? ${now} : Reflect.get(target, key, receiver),
  })`;
}
