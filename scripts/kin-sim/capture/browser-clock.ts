export const fixBrowserDate = (epoch: number) => `(() => {
  const epoch = ${JSON.stringify(epoch)};
  const NativeDate = Date;
  globalThis.Date = new Proxy(NativeDate, {
    construct: (target, args, newTarget) =>
      Reflect.construct(target, args.length === 0 ? [epoch] : args, newTarget),
    apply: () => new NativeDate(epoch).toString(),
    get: (target, key, receiver) => key === "now" ? () => epoch : Reflect.get(target, key, receiver),
  });
})()`;
